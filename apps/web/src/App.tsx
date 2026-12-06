import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  CAMERA_ACTIONS,
  createEngine,
  DATE_PRESETS,
  engine,
  LAYER_IDS,
  LOAD_STAGES,
  QUALITY_TIERS,
  setEngine,
  type CameraAction,
  type CameraInfo,
  type Card,
  type CardField,
  type SearchResult,
  type DatePreset,
  type Engine,
  type EngineError,
  type LayerId,
  type ProgressInfo,
  type QualityTier,
  type StreetState,
  type TierInfo,
  type TimeInfo,
} from './engine';
import { clock, distance, formatLink, indianNumber, latLon, parseLink } from './format';
import { useHudLayout } from './hudLayout';
import { t, type Lang, type MessageKey } from './i18n';
import { useShell, WEATHERS, type TimePreset, type WeatherId } from './store';

const SCENE_ROOT = '/scene/';
const LINK_EVERY_MS = 1000;
const HINT_KEY = 'jaipur-twin.hint-seen';
const TIME_PRESETS: TimePreset[] = ['sunrise', 'midday', 'golden', 'night'];

function safeStorage(read: boolean, value?: string): string | null {
  try {
    if (read) return localStorage.getItem(HINT_KEY);
    localStorage.setItem(HINT_KEY, value ?? '1');
  } catch {
    // Private windows and blocked storage: the hint just shows again next time.
  }
  return null;
}

/** The deep link for the current view, time and layers (docs/05 section 5). */
function currentLink(c: CameraInfo): string {
  const { time, layers } = useShell.getState();
  return formatLink({ ...c, time, layers: LAYER_IDS.filter((id) => layers[id]) });
}

/** The canvas and the engine's lifetime. The engine owns the canvas; React never re-renders it. */
function CityCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lang = useShell((s) => s.lang);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const e = createEngine();
    setEngine(e);
    const set = useShell.getState().set;
    let lastLink = 0;
    const link = parseLink(location.hash);
    const params = new URLSearchParams(location.search);
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (link?.layers) set({ layers: Object.fromEntries(LAYER_IDS.map((id) => [id, link.layers!.includes(id)])) as Record<LayerId, boolean> });
    set({ reducedMotion });
    const off = [
      e.on('progress', (p) => {
        const { stage, fraction } = p as ProgressInfo;
        set({ stage, fraction });
        if (stage === 'terrain' && fraction >= 1) {
          const places = e.placeGroups();
          set({ buildings: e.summary()?.buildings ?? null, timePresets: e.timePresets(), chips: e.chips(), about: e.about(), time: e.getTime(), placeGroups: places.groups, placesOn: places.on });
          const { layers, lang: current } = useShell.getState();
          for (const id of LAYER_IDS) if (id !== 'region') e.setLayer(id, layers[id]);
          e.setLanguage(current);
        }
      }),
      e.on('camera', (c) => {
        set({ camera: c as CameraInfo });
        const now = performance.now();
        if (now - lastLink > LINK_EVERY_MS) {
          lastLink = now;
          history.replaceState(null, '', currentLink(c as CameraInfo));
        }
      }),
      e.on('time', (info) => set({ time: (info as TimeInfo).minutes })),
      e.on('pick', (card) => set({ card: card as Card | null })),
      e.on('street', (st) => set({ street: st as StreetState | null })),
      e.on('tier', (p) => set({ tier: (p as TierInfo).tier, auto: (p as TierInfo).auto })),
      e.on('error', (err) => set({ error: err as EngineError })),
    ];
    if (params.has('probe')) {
      (window as unknown as { __jaipurTwin: Engine }).__jaipurTwin = e;
      set({ hintVisible: false });
    }
    const quality = params.get('quality');
    void e
      .mount(canvas, SCENE_ROOT, {
        view: link ?? undefined,
        quality: QUALITY_TIERS.includes(quality as QualityTier) ? (quality as QualityTier) : undefined,
        reducedMotion,
        minutesIST: link?.time,
      })
      .catch((error: unknown) => {
        if (!useShell.getState().error) set({ error: { kind: 'other', message: String(error) } });
      });
    if (safeStorage(true)) set({ hintVisible: false });
    const hideHint = () => {
      if (!useShell.getState().hintVisible) return;
      set({ hintVisible: false });
      safeStorage(false);
    };
    for (const type of ['pointerdown', 'wheel', 'keydown'] as const) canvas.addEventListener(type, hideHint);
    return () => {
      for (const undo of off) undo();
      for (const type of ['pointerdown', 'wheel', 'keydown'] as const) canvas.removeEventListener(type, hideHint);
      e.dispose();
      setEngine(null);
    };
  }, []);

  useEffect(() => {
    const unsubscribe = useShell.subscribe((state, previous) => {
      const e = engine();
      if (!e) return;
      if (state.requestedTier !== previous.requestedTier && state.requestedTier) e.setQuality(state.requestedTier);
      if (state.lang !== previous.lang) e.setLanguage(state.lang);
      if (state.time !== previous.time && state.time !== e.getTime()) e.setTime(state.time);
      if (state.datePreset !== previous.datePreset) e.setDatePreset(state.datePreset);
      if (state.weather !== previous.weather) e.setWeather(state.weather);
      if (state.placesOn !== previous.placesOn) e.setPlaceGroups(state.placesOn);
      for (const id of LAYER_IDS) if (state.layers[id] !== previous.layers[id]) e.setLayer(id, state.layers[id]);
    });
    return unsubscribe;
  }, []);

  return (
    <div className="city-wrap">
      <canvas ref={canvasRef} className="city" tabIndex={0} aria-label={t('map_label', lang)} />
    </div>
  );
}

const Workspace = lazy(() => import('./eventflow/Workspace'));

type Mode = 'explore' | 'eventflow' | 'traveller';

function ModeSwitch() {
  const { lang, mode, set } = useShell();
  return (
    <div className="mode-switch" role="group" aria-label={t('mode_eventflow', lang)}>
      {(['explore', 'eventflow', 'traveller'] as Mode[]).map((m) => (
        <button key={m} type="button" aria-pressed={mode === m} data-testid={`mode-${m}`} onClick={() => set({ mode: m, card: null })}>
          {t(`mode_${m}` as MessageKey, lang)}
        </button>
      ))}
    </div>
  );
}

function EntryChoice() {
  const { lang, entryOpen, set } = useShell();
  if (!entryOpen) return null;
  const choose = (mode: Mode) => {
    safeStorage(false, '1');
    set({ mode, entryOpen: false });
  };
  return (
    <div className="entry" role="dialog" aria-modal="true" aria-label={t('entry_title', lang)} data-testid="entry">
      <div className="panel entry__card">
        <h2>{t('entry_title', lang)}</h2>
        <button type="button" onClick={() => choose('explore')}>{t('entry_explore', lang)}</button>
        <button type="button" onClick={() => choose('eventflow')}>{t('entry_plan', lang)}</button>
        <button type="button" onClick={() => choose('traveller')}>{t('entry_travel', lang)}</button>
      </div>
    </div>
  );
}

/** Mode, kiosk and the first-visit choice from the address (?mode=, ?kiosk=1) and storage. */
function useEntry(): void {
  const set = useShell((s) => s.set);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const kiosk = params.get('kiosk') === '1';
    const mode = params.get('mode');
    const quiet = params.has('probe') || location.hash.length > 1 || mode !== null;
    set({
      kiosk,
      mode: mode === 'eventflow' || mode === 'traveller' ? mode : 'explore',
      entryOpen: kiosk || (!quiet && safeStorage(true) === null),
    });
  }, [set]);
}

function Wordmark() {
  return (
    <h1 className="wordmark">
      <span className="wordmark__latin" lang="en">
        {t('wordmark_latin')}
      </span>{' '}
      <span className="wordmark__devanagari" lang="hi">
        {t('wordmark_devanagari')}
      </span>
    </h1>
  );
}

function TitleCard() {
  const lang = useShell((s) => s.lang);
  const buildings = useShell((s) => s.buildings);
  return (
    <header className="panel title-card">
      <Wordmark />
      {buildings !== null && (
        <p className="title-card__subtitle">{t('subtitle', lang).replace('{count}', indianNumber(buildings))}</p>
      )}
      <p className="title-card__subtitle">{t('headline', lang)}</p>
      <ModeSwitch />
    </header>
  );
}

const STAGE_KEYS: Record<string, MessageKey> = {
  terrain: 'stage_terrain',
  buildings: 'stage_buildings',
  lighting: 'stage_lighting',
};

function Loading() {
  const { stage, fraction, lang, error } = useShell();
  if (stage === 'ready' || error) return null;
  const index = LOAD_STAGES.indexOf(stage);
  const overall = Math.min(1, (index + fraction) / (LOAD_STAGES.length - 1));
  const key = STAGE_KEYS[stage];
  return (
    <div className="loading" role="status" aria-live="polite">
      <Wordmark />
      <div className="loading__bar" aria-hidden="true">
        <div className="loading__fill" style={{ inlineSize: `${Math.round(overall * 100)}%` }} />
      </div>
      {key && <p className="loading__stage">{t(key, lang)}</p>}
    </div>
  );
}

function Compass() {
  const { camera, lang } = useShell();
  const bearing = camera?.bearing ?? 0;
  return (
    <button type="button" className="compass" aria-label={t('compass', lang)} title={t('compass', lang)} onClick={() => engine()?.cameraAction('north')}>
      <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" style={{ transform: `rotate(${-bearing}deg)` }}>
        <path d="M12 2 L16 12 L12 10 L8 12 Z" fill="var(--accent)" />
        <path d="M12 22 L8 12 L12 14 L16 12 Z" fill="var(--text-dim)" />
      </svg>
    </button>
  );
}

function LayerToggles() {
  const { layers, lang, set } = useShell();
  return (
    <div className="layers" role="group" aria-label={t('layers', lang)}>
      {LAYER_IDS.map((id) => (
        <button
          key={id}
          type="button"
          aria-pressed={layers[id]}
          onClick={() => set({ layers: { ...useShell.getState().layers, [id]: !layers[id] } })}
        >
          {t(`layer_${id}` as MessageKey, lang)}
        </button>
      ))}
    </div>
  );
}

function Controls() {
  const { lang, tier, auto, setLang, set, sheetOpen } = useShell();
  const tierName = (q: QualityTier) => t(`tier_${q}` as MessageKey, lang);
  const value = auto ? 'auto' : (tier ?? 'auto');
  return (
    <nav className={`panel controls${sheetOpen ? ' controls--open' : ''}`} aria-label={t('detail', lang)}>
      <Compass />
      <button type="button" className="controls__sheet" aria-expanded={sheetOpen} onClick={() => set({ sheetOpen: !sheetOpen })}>
        {t('layers', lang)}
      </button>
      <LayerToggles />
      <label className="controls__detail">
        <span className="visually-hidden">{t('detail', lang)}</span>
        <select value={value} onChange={(e) => set({ requestedTier: e.target.value as QualityTier })}>
          {QUALITY_TIERS.map((q) => (
            <option key={q} value={q}>
              {q === 'auto' && tier ? `${tierName('auto')} · ${tierName(tier)}` : tierName(q)}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className="controls__about" onClick={() => set({ aboutOpen: true })}>
        {t('about', lang)}
      </button>
      <div className="controls__lang" role="group" aria-label={t('language', lang)}>
        {(['en', 'hi'] as Lang[]).map((code) => (
          <button key={code} type="button" aria-pressed={lang === code} lang={code} onClick={() => setLang(code)}>
            {code === 'en' ? 'EN' : 'हिं'}
          </button>
        ))}
      </div>
    </nav>
  );
}

function Dock() {
  const { lang, chips, time, timePresets, datePreset, weather, set, stage } = useShell();
  if (stage === 'terrain') return null;
  const about = useShell.getState().about;
  return (
    <section className="panel dock" aria-label={t('time_label', lang)}>
      <div className="dock__chips" role="group" aria-label={t('landmarks', lang)}>
        {chips.map((c) => (
          <button key={c.id} type="button" className="chip" lang={lang === 'hi' && c.nameHi ? 'hi' : 'en'} onClick={() => void engine()?.flyTo(c.id)}>
            {lang === 'hi' && c.nameHi ? c.nameHi : c.name}
          </button>
        ))}
      </div>
      <div className="dock__time">
        <label className="dock__slider">
          <span className="visually-hidden">{t('time_label', lang)}</span>
          <input type="range" min={0} max={1439} step={1} value={time} onChange={(e) => set({ time: Number(e.target.value) })} />
        </label>
        <output className="dock__clock" title={about ? t('sun_for', lang).replace('{date}', about.sunDate) : undefined}>
          {clock(time)} {t('ist', lang)}
        </output>
        <div className="dock__presets" role="group" aria-label={t('time_label', lang)}>
          {TIME_PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={timePresets !== null && Math.abs(timePresets[p] - time) < 1}
              onClick={() => timePresets && set({ time: timePresets[p] })}
            >
              {t(`preset_${p}` as MessageKey, lang)}
            </button>
          ))}
        </div>
        <div className="dock__weather" role="group" aria-label={t('weather_label', lang)}>
          {WEATHERS.map((w) => (
            <button key={w} type="button" aria-pressed={weather === w} onClick={() => set({ weather: w as WeatherId })}>
              {t(`weather_${w}` as MessageKey, lang)}
            </button>
          ))}
        </div>
        <div className="dock__dates" role="group" aria-label={t('date_label', lang)}>
          {DATE_PRESETS.map((d) => (
            <button key={d} type="button" aria-pressed={datePreset === d} onClick={() => set({ datePreset: d as DatePreset })}>
              {t(`date_${d}` as MessageKey, lang)}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

const CAMERA_ICONS: Record<CameraAction | 'orbit' | 'fullscreen', string> = {
  overview: '⌂',
  topDown: '⊙',
  orbit: '↻',
  recentre: '◎',
  zoomIn: '+',
  zoomOut: '−',
  north: 'N',
  fullscreen: '⛶',
};

function CameraButtons() {
  const { lang, autoOrbit, reducedMotion, set, stage } = useShell();
  if (stage === 'terrain') return null;
  const actions: readonly string[] = CAMERA_ACTIONS;
  const order: (CameraAction | 'orbit' | 'fullscreen')[] = ['overview', 'topDown', 'orbit', 'recentre', 'zoomIn', 'zoomOut', 'fullscreen'];
  const label = (a: CameraAction | 'orbit' | 'fullscreen') =>
    a === 'orbit' && reducedMotion ? t('orbit_reduced', lang) : t(`cam_${a === 'orbit' ? 'orbit' : a}` as MessageKey, lang);
  return (
    <div className="panel camera" role="group" aria-label={t('camera', lang)}>
      {order.map((a) => (
        <button
          key={a}
          type="button"
          aria-label={label(a)}
          title={label(a)}
          aria-pressed={a === 'orbit' ? autoOrbit : undefined}
          disabled={a === 'orbit' && reducedMotion}
          onClick={() => {
            const e = engine();
            if (!e) return;
            if (a === 'orbit') set({ autoOrbit: e.setAutoOrbit(!autoOrbit) });
            else if (a === 'fullscreen') {
              if (document.fullscreenElement) void document.exitFullscreen();
              else void document.documentElement.requestFullscreen?.();
            } else if (actions.includes(a)) e.cameraAction(a as CameraAction);
          }}
        >
          <span aria-hidden="true">{CAMERA_ICONS[a]}</span>
        </button>
      ))}
    </div>
  );
}

const SOURCE_KEYS: Record<string, MessageKey> = {
  curated: 'source_curated',
  mapped: 'source_mapped',
  satellite: 'source_satellite',
  default: 'source_default',
};

function percent(part: number, whole: number): string {
  return whole ? `${((100 * part) / whole).toFixed(2)} %` : '0 %';
}

function AboutPanel() {
  const { about, aboutOpen, lang, set } = useShell();
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!aboutOpen) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') set({ aboutOpen: false });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [aboutOpen, set]);
  if (!aboutOpen || !about) return null;
  const pick = (b: { en: string; hi: string }) => (lang === 'hi' ? b.hi : b.en);
  return (
    <div className="about-backdrop" onClick={() => set({ aboutOpen: false })}>
      <section className="panel about" role="dialog" aria-modal="true" aria-labelledby="about-title" onClick={(e) => e.stopPropagation()}>
        <header className="about__head">
          <h2 id="about-title">{t('about_title', lang)}</h2>
          <button ref={closeRef} type="button" onClick={() => set({ aboutOpen: false })}>
            {t('close', lang)}
          </button>
        </header>
        <p>{pick(about.about)}</p>
        <h3>{t('about_heights', lang)}</h3>
        <table className="about__table" data-testid="height-sources">
          <thead>
            <tr>
              <th scope="col">{t('col_source', lang)}</th>
              <th scope="col">{t('col_buildings', lang)}</th>
              <th scope="col">{t('col_share', lang)}</th>
            </tr>
          </thead>
          <tbody>
            {about.heightSources.map((row) => (
              <tr key={row.source} data-source={row.source}>
                <th scope="row">{SOURCE_KEYS[row.source] ? t(SOURCE_KEYS[row.source]!, lang) : row.source}</th>
                <td data-count={row.count}>{indianNumber(row.count)}</td>
                <td>{percent(row.count, about.total)}</td>
              </tr>
            ))}
            <tr>
              <th scope="row">{t('total', lang)}</th>
              <td data-count={about.total}>{indianNumber(about.total)}</td>
              <td>100 %</td>
            </tr>
          </tbody>
        </table>
        {(
          [
            ['about_real', about.real],
            ['about_generated', about.generated],
            ['about_limits', about.limits],
          ] as const
        ).map(([key, list]) => (
          <div key={key}>
            <h3>{t(key, lang)}</h3>
            <ul>
              {list.map((item, i) => (
                <li key={i}>{pick(item)}</li>
              ))}
            </ul>
          </div>
        ))}
        <h3>{t('about_data', lang)}</h3>
        <ul className="about__data" lang="en">
          {about.sources.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
        <h3>{t('about_build', lang)}</h3>
        <dl className="about__build">
          <dt>{t('build_scene', lang)}</dt>
          <dd data-testid="scene-hash">{about.hash}</dd>
          <dt>{t('build_date', lang)}</dt>
          <dd>{about.builtAt}</dd>
          <dt>{t('build_overture', lang)}</dt>
          <dd>{about.overtureRelease}</dd>
        </dl>
      </section>
    </div>
  );
}

function PlacesBar() {
  const { lang, placeGroups, placesOn, set, stage } = useShell();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ query: string; results: SearchResult[] } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ask = (text: string) => {
    setQuery(text);
    if (timer.current) clearTimeout(timer.current);
    if (text.trim().length < 2) return;
    timer.current = setTimeout(() => void engine()?.search(text).then((results) => setFound({ query: text, results })), 150);
  };
  const results = query.trim().length >= 2 && found?.query === query ? found.results : null;
  if (stage === 'terrain' || !placeGroups.length) return null;
  const go = async (r: SearchResult) => {
    const e = engine();
    if (!e) return;
    setFound(null);
    setQuery('');
    await e.flyToPoint(r.x, r.z, r.kind === 'locality' ? 1200 : 450);
    const card = r.ref ? await e.openCard(r.kind === 'landmark' ? `l:${r.ref}` : r.ref) : null;
    if (card) set({ card });
  };
  return (
    <section className="panel places-bar" aria-label={t('places_label', lang)}>
      <div className="places-bar__search">
        <input
          type="search"
          value={query}
          placeholder={t('search_placeholder', lang)}
          aria-label={t('search_placeholder', lang)}
          onChange={(e) => ask(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && results?.[0]) void go(results[0]);
            if (e.key === 'Escape') setQuery('');
          }}
        />
        {results && (
          <ul className="places-bar__results" role="listbox">
            {results.length === 0 && <li className="places-bar__none">{t('search_none', lang)}</li>}
            {results.map((r, i) => (
              <li key={`${r.ref}-${i}`} role="option" aria-selected={false}>
                <button type="button" onClick={() => void go(r)}>
                  <span lang={lang === 'hi' && r.nameHi ? 'hi' : 'en'}>{lang === 'hi' && r.nameHi ? r.nameHi : r.name}</span>
                  <small>{groupLabel(placeGroups, r.kind, lang) ?? t(`kind_${r.kind}` as MessageKey, lang)}</small>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="places-bar__chips" role="group" aria-label={t('places_label', lang)}>
        {placeGroups.filter((g) => g.chip).map((g) => (
          <button
            key={g.id}
            type="button"
            aria-pressed={placesOn.includes(g.id)}
            onClick={() => set({ placesOn: placesOn.includes(g.id) ? placesOn.filter((x) => x !== g.id) : [...placesOn, g.id] })}
          >
            <span aria-hidden="true" className={`jt-place jt-place--${g.id} jt-place--chip`}>{g.glyph}</span> {lang === 'hi' ? g.label_hi : g.label}
          </button>
        ))}
      </div>
    </section>
  );
}

function groupLabel(groups: { id: string; label: string; label_hi: string }[], id: string, lang: Lang): string | null {
  const g = groups.find((x) => x.id === id);
  return g ? (lang === 'hi' ? g.label_hi : g.label) : null;
}

function formatField(f: CardField, lang: Lang): string {
  if (f.translate) return t(String(f.value) as MessageKey, lang);
  if (typeof f.value === 'number') {
    if (f.unit === 'km') return `${(f.value / 1000).toFixed(1)} km`;
    return `${indianNumber(f.value)}${f.value % 1 ? `.${String(f.value).split('.')[1]}` : ''}${f.unit ? ` ${f.unit}` : ''}`;
  }
  return f.value;
}

function CardPanel() {
  const { card, lang, placeGroups, streetNote, set } = useShell();
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!card) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        set({ card: null });
        engine()?.clearHighlight();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [card, set]);
  if (!card) return null;
  const close = () => {
    set({ card: null });
    engine()?.clearHighlight();
  };
  const title =
    (lang === 'hi' && card.titleHi) || card.title || (card.kind === 'building' ? t('building', lang) : card.kind === 'road' || card.kind === 'bridge' ? t('unnamed_road', lang) : '');
  const type = card.typeKey.startsWith('group_')
    ? groupLabel(placeGroups, card.typeKey.slice(6), lang)
    : t(card.typeKey as MessageKey, lang);
  return (
    <section className="panel card" role="dialog" aria-label={t('card_label', lang)} data-testid="card">
      <header className="card__head">
        <div>
          <h2 lang={lang === 'hi' && card.titleHi ? 'hi' : 'en'}>{title}</h2>
          <p className="card__type">
            {type}
            {card.typeText ? <span lang="en"> · {card.typeText}</span> : null}
          </p>
        </div>
        <button ref={closeRef} type="button" aria-label={t('close', lang)} onClick={close}>
          ×
        </button>
      </header>
      <dl className="card__fields">
        {card.fields.map((f, i) => (
          <div key={i}>
            <dt>{t(f.key as MessageKey, lang)}</dt>
            <dd>{f.href ? <a href={f.href} target="_blank" rel="noopener noreferrer">{formatField(f, lang)}</a> : formatField(f, lang)}</dd>
          </div>
        ))}
        {card.confidence && (
          <div>
            <dt>{t('card_confidence', lang)}</dt>
            <dd>
              {t(`band_${card.confidence.band}` as MessageKey, lang)} ({card.confidence.value.toFixed(2)})
            </dd>
          </div>
        )}
      </dl>
      <p className="card__source" data-testid="card-source">
        {t('card_source', lang)}: <span lang="en">{card.source}</span>
      </p>
      <div className="card__actions">
        <button type="button" onClick={() => void engine()?.orbitAround(card.x, card.z)}>
          {t('card_orbit', lang)}
        </button>
        <button
          type="button"
          data-testid="look-around"
          onClick={() =>
            void engine()?.lookAround(card.x, card.z).then((ok) => {
              set(ok ? { card: null, streetNote: false } : { streetNote: true });
              if (ok) engine()?.clearHighlight();
            })
          }
        >
          {t('card_look_around', lang)}
        </button>
      </div>
      {streetNote && <p className="card__note">{t('street_none', lang)}</p>}
    </section>
  );
}

/** Street-level bar: what this view is, how to move, back to the map, panorama, motion sensor. */
function StreetBar() {
  const { street, lang } = useShell();
  const [saving, setSaving] = useState(false);
  if (!street?.active) return null;
  const touch = typeof window !== 'undefined' && matchMedia('(pointer: coarse)').matches;
  const canGyro = touch && 'DeviceOrientationEvent' in window;
  const save = async () => {
    setSaving(true);
    try {
      const pano = await engine()?.exportPanorama();
      if (!pano) return;
      const url = URL.createObjectURL(pano.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `jaipur-twin-generated-view-${street.lat.toFixed(5)}-${street.lon.toFixed(5)}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className="panel street-bar" aria-label={t('street_title', lang)} data-testid="street-bar">
      <div>
        <p className="street-bar__title">{t('street_title', lang)}</p>
        <p className="street-bar__hint">{t(touch ? 'street_hint_touch' : 'street_hint', lang)}</p>
      </div>
      <div className="street-bar__actions">
        <button type="button" onClick={() => engine()?.exitLookAround()} data-testid="street-back">
          {t('street_back', lang)}
        </button>
        <button type="button" onClick={() => void save()} disabled={saving} data-testid="street-panorama">
          {t(saving ? 'street_saving' : 'street_panorama', lang)}
        </button>
        {canGyro && (
          <button type="button" aria-pressed={street.gyro} onClick={() => void engine()?.setGyro(!street.gyro)}>
            {t(street.gyro ? 'street_gyro_off' : 'street_gyro_on', lang)}
          </button>
        )}
      </div>
    </section>
  );
}

function Readout() {
  const { camera, lang } = useShell();
  if (!camera) return null;
  const place = (lang === 'hi' && camera.localityHi) || camera.locality;
  const ward = camera.wardNumber !== null ? (lang === 'hi' ? `वार्ड ${camera.wardNumber}` : camera.ward) : t('outside_wards', lang);
  return (
    <section className="panel readout" aria-label={t('readout_label', lang)} aria-live="polite">
      <p className="readout__place">{[place, ward].filter(Boolean).join(' · ')}</p>
      <p className="readout__coords">
        {latLon(camera.lat, camera.lon)} · {t('eye_height', lang)} {distance(camera.eyeAboveGround)}
      </p>
    </section>
  );
}

function Hint() {
  const { hintVisible, stage, lang } = useShell();
  if (!hintVisible || stage !== 'ready') return null;
  return <p className="hint">{t('hint', lang)}</p>;
}

function Notice() {
  const lang = useShell((s) => s.lang);
  return <p className="notice">{t('notice', lang)}</p>;
}

const ERROR_KEYS: Record<EngineError['kind'], MessageKey> = {
  'no-webgl2': 'error_no_webgl2',
  'no-scene': 'error_no_scene',
  'context-lost': 'error_context_lost',
  other: 'error_other',
};

function ErrorPanel() {
  const { error, lang } = useShell();
  if (!error || error.kind === 'context-lost') return null;
  return (
    <div className="error" role="alert">
      <Wordmark />
      <p>{t(ERROR_KEYS[error.kind], lang)}</p>
    </div>
  );
}

export function App() {
  const lang = useShell((s) => s.lang);
  const mode = useShell((s) => s.mode);
  const kiosk = useShell((s) => s.kiosk);
  const stage = useShell((s) => s.stage);
  // Street level: on phones app.css hides the map-only panels so the street has the screen.
  const street = useShell((s) => s.street?.active === true);
  const mainRef = useRef<HTMLElement>(null);
  useEntry();
  useHudLayout(mainRef);
  const explore = mode === 'explore';
  const placesOn = useShell((s) => s.placesOn);
  // Place icons belong to Explore; the planning view shows the overlays instead.
  useEffect(() => {
    if (stage === 'ready') engine()?.setPlaceGroups(explore ? placesOn : []);
  }, [explore, stage, placesOn]);
  // So does look-around: its Back button lives in Explore, so leaving Explore leaves the street.
  useEffect(() => {
    if (stage === 'ready') engine()?.setLookAroundAllowed(explore);
  }, [explore, stage]);
  return (
    <main ref={mainRef} className={kiosk ? 'app kiosk' : 'app'} lang={lang} data-mode={mode} data-street={street || undefined}>
      <CityCanvas />
      <Notice />
      <TitleCard />
      <Controls />
      {explore && <CameraButtons />}
      {explore && <PlacesBar />}
      {explore && <CardPanel />}
      {explore && <StreetBar />}
      {explore && <Readout />}
      {explore && <Dock />}
      {explore && <Hint />}
      {!explore && stage === 'ready' && (
        <Suspense fallback={null}>
          <Workspace traveller={mode === 'traveller'} />
        </Suspense>
      )}
      <AboutPanel />
      <EntryChoice />
      <Loading />
      <ErrorPanel />
    </main>
  );
}

