import { t } from './i18n';

/** Phase 0: a blank page with the wordmark. The 3D city mounts here from Phase 3. */
export function App() {
  return (
    <main className="stage">
      <h1 className="wordmark">
        <span className="wordmark__latin" lang="en">
          {t('wordmark_latin')}
        </span>{' '}
        <span className="wordmark__devanagari" lang="hi">
          {t('wordmark_devanagari')}
        </span>
      </h1>
    </main>
  );
}
