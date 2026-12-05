import { useEffect, useRef } from 'react';
import {
  createEngine,
  LOAD_STAGES,
  QUALITY_TIERS,
  type CameraInfo,
  type Engine,
  type EngineError,
  type ProgressInfo,
  type QualityTier,
  type TierInfo,
} from './engine';
import { distance, formatLink, indianNumber, latLon, parseLink } from './format';
import { t, type Lang, type MessageKey } from './i18n';
import { useShell } from './store';

const SCENE_ROOT = '/scene/';
const LINK_EVERY_MS = 1000;
const HINT_KEY = 'jaipur-twin.hint-seen';

function safeStorage(read: boolean, value?: string): string | null {
  try {
    if (read) return localStorage.getItem(HINT_KEY);
    localStorage.setItem(HINT_KEY, value ?? '1');
  } catch {
    // Private windows and blocked storage: the hint just shows again next time.
  }
  return null;
}

/** The canvas and the engine's lifetime. The engine owns the canvas; React never re-renders it. */
function CityCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const lang = useShell((s) => s.lang);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = createEngine();
    engineRef.current = engine;
    const set = useShell.getState().set;
    let lastLink = 0;
    const off = [
      engine.on('progress', (p) => {
        const { stage, fraction } = p as ProgressInfo;
        set({ stage, fraction });
        if (stage === 'terrain' && fraction >= 1) set({ buildings: engine.summary()?.buildings ?? null });
      }),
      engine.on('camera', (c) => {
        set({ camera: c as CameraInfo });
        const now = performance.now();
        if (now - lastLink > LINK_EVERY_MS) {
          lastLink = now;
          history.replaceState(null, '', formatLink(c as CameraInfo));
        }
      }),
      engine.on('tier', (p) => set({ tier: (p as TierInfo).tier, auto: (p as TierInfo).auto })),
      engine.on('error', (e) => set({ error: e as EngineError })),
    ];
    const params = new URLSearchParams(location.search);
    if (params.has('probe')) (window as unknown as { __jaipurTwin: Engine }).__jaipurTwin = engine;
    const quality = params.get('quality');
    void engine
      .mount(canvas, SCENE_ROOT, {
        view: parseLink(location.hash) ?? undefined,
        quality: QUALITY_TIERS.includes(quality as QualityTier) ? (quality as QualityTier) : undefined,
        reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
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
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    const unsubscribe = useShell.subscribe((state, previous) => {
      if (state.requestedTier !== previous.requestedTier && state.requestedTier) {
        engineRef.current?.setQuality(state.requestedTier);
      }
    });
    return unsubscribe;
  }, []);

  return <canvas ref={canvasRef} className="city" tabIndex={0} aria-label={t('map_label', lang)} />;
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

function Controls() {
  const { lang, tier, auto, setLang, set } = useShell();
  const tierName = (q: QualityTier) => t(`tier_${q}` as MessageKey, lang);
  const value = auto ? 'auto' : (tier ?? 'auto');
  return (
    <nav className="panel controls" aria-label={t('detail', lang)}>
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
      <div className="controls__lang" role="group" aria-label={t('language', lang)}>
        {(['en', 'hi'] as Lang[]).map((code) => (
          <button
            key={code}
            type="button"
            aria-pressed={lang === code}
            lang={code}
            onClick={() => setLang(code)}
          >
            {code === 'en' ? 'EN' : 'हिं'}
          </button>
        ))}
      </div>
    </nav>
  );
}

function Readout() {
  const { camera, lang } = useShell();
  if (!camera) return null;
  const place = (lang === 'hi' && camera.localityHi) || camera.locality;
  const ward = camera.wardNumber !== null ? camera.ward : t('outside_wards', lang);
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
  return (
    <main className="app" lang={lang}>
      <CityCanvas />
      <Notice />
      <TitleCard />
      <Controls />
      <Readout />
      <Hint />
      <Loading />
      <ErrorPanel />
    </main>
  );
}
