import { Link, NavLink } from "react-router-dom";
import { useEffect, useSyncExternalStore } from "react";
import { LANGUAGES, LANGUAGE_LABELS } from "../contracts";
import { getDeviceSnapshot, prepareOnDevice, probeOnDevice, subscribeDevice } from "../ai/hybrid";
import { useI18n } from "../i18n";
import { Logo } from "./ui";

export function Header({ landing = false }: { landing?: boolean }) {
  const device = useSyncExternalStore(subscribeDevice, getDeviceSnapshot, getDeviceSnapshot);
  const { language, setLanguage, translating, t } = useI18n();
  useEffect(() => {
    void probeOnDevice();
  }, []);
  return (
    <header className="site-header">
      <Link to="/" className="brand">
        <Logo />
        AccessLens
      </Link>
      <nav className="nav" aria-label="Main">
        {landing && (
          <>
            <a href="#how">{t("how")}</a>
            <a href="#hybrid">{t("privateByDesign")}</a>
            <a href="#planners">{t("forPlanners")}</a>
            <a href="https://github.com/venvennnn/accesslens">GitHub</a>
          </>
        )}
        {!landing && (
          <>
            <NavLink to="/app">Map</NavLink>
            <NavLink to="/planner">Planner</NavLink>
          </>
        )}
        <button
          type="button"
          className="ai-pill"
          onClick={() => {
            void probeOnDevice();
            void prepareOnDevice().catch(() => undefined);
          }}
        >
          {translating ? "Translating…" : device.detail}
        </button>
        <label className="label" htmlFor="lang" style={{ margin: 0 }}>
          <span className="live">Language</span>
          <select id="lang" className="lang" value={language} aria-label="Language" onChange={(event) => setLanguage(event.target.value as typeof language)}>
            {LANGUAGES.map((code) => (
              <option key={code} value={code}>{LANGUAGE_LABELS[code]}</option>
            ))}
          </select>
        </label>
        {landing ? (
          <Link className="btn btn-primary" to="/app">{t("tryDemo")}</Link>
        ) : (
          <Link className="btn btn-primary" to="/app">{t("reportBarrier")}</Link>
        )}
      </nav>
    </header>
  );
}
