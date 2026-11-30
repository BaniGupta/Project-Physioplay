// Physiotherapist home: every patient they manage, this week's practice, alerts, and "+ Add patient".
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { useT } from "../i18n";
import TopBar from "../components/TopBar";
import { Sparkline } from "../components/Charts";
import { courseLabel } from "../exercises";

export function useAgo() {
  const { t } = useT();
  return (n) => (n == null ? t("ago.never") : n === 0 ? t("ago.today") : n === 1 ? t("ago.yesterday") : t("ago.days", { n }));
}

/** Alert codes from the backend -> a sentence in the current language. */
export function useAlertText() {
  const { t } = useT();
  return (a) => {
    const p = a.params || {};
    const exercise = p.exercise ? t(`ex.${p.exercise}.name`) : "";
    if (a.type === "pain") return t("alert.pain", { pain: p.pain, exercise });
    if (a.type === "target_lowered") return t("alert.target_lowered", { exercise, target: Math.round(p.target) });
    if (a.type === "missed") return p.days == null ? t("alert.notstarted") : t("alert.missed", { days: p.days });
    return a.type;
  };
}

export function AlertBar({ type }) {
  const color = type === "pain" ? "var(--rani)" : type === "missed" ? "var(--marigold)" : "var(--ink-3)";
  return <span className="bar" style={{ background: color }} />;
}

export default function PhysioDashboard() {
  const { t, errText } = useT();
  const ago = useAgo();
  const alertText = useAlertText();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const nav = useNavigate();

  const load = useCallback(() => api.get("/physio/overview").then(setData).catch((e) => setError(errText(e))), [errText]);
  useEffect(() => { load(); }, [load]);

  async function resolve(id) {
    try { await api.post(`/physio/alerts/${id}/resolve`); load(); } catch (e) { setError(errText(e)); }
  }

  if (error && !data) return <><TopBar /><main className="page"><div className="error">{error}</div></main></>;
  if (!data) return <><TopBar /><main className="page"><p className="muted">{t("common.loading")}</p></main></>;

  const { patients, alerts, models } = data;
  const withPlan = patients.filter((p) => p.course);
  const onTrack = withPlan.filter((p) => p.flags.length === 0).length;
  const modelNames = Object.values(models);
  const open = (id) => nav(`/physio/patients/${id}`);

  return (
    <>
      <TopBar />
      <main className="page stack" style={{ "--gap": "26px" }}>
        <div className="spread" style={{ flexWrap: "wrap", alignItems: "end" }}>
          <div className="stack" style={{ "--gap": "6px" }}>
            <h1>{t("physio.title")}</h1>
            {withPlan.length > 0 && <p className="muted">{t("physio.ontrack", { n: onTrack, total: withPlan.length })}</p>}
          </div>
          <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
            <span className={`chip model-chip ${modelNames.length ? "chip-sarson" : ""}`}>
              <span className="dot" />
              {modelNames.length ? t("physio.ml", { names: modelNames.join(", ") }) : t("physio.rules")}
            </span>
            <Link to="/physio/patients/new" className="btn btn-marigold">+ {t("physio.add")}</Link>
          </div>
        </div>

        <div className="physio-grid">
          <section className="panel" style={{ padding: 8, overflowX: "auto" }}>
            {patients.length === 0 ? (
              <div className="empty stack" style={{ margin: 12, "--gap": "12px" }}>
                <p>{t("physio.none")}</p>
                <div><Link to="/physio/patients/new" className="btn btn-marigold">+ {t("physio.add")}</Link></div>
              </div>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>{t("physio.col.patient")}</th>
                    <th>{t("physio.col.week")}</th>
                    <th className="hide-mobile">{t("physio.col.last")}</th>
                    <th className="hide-mobile">{t("physio.col.trend")}</th>
                    <th>{t("physio.col.status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {patients.map((p) => (
                    <tr key={p.id} className="clickable" tabIndex={0} onClick={() => open(p.id)}
                      onKeyDown={(e) => e.key === "Enter" && open(p.id)}>
                      <td className="patient-name">
                        <strong>{p.name}</strong>
                        <span className="faint">{p.course ? courseLabel(t, p.course) : t("physio.noplan")}</span>
                        {p.course && <span className="snippet">{p.course.description}</span>}
                      </td>
                      <td>
                        {p.course ? (
                          <>
                            <div className="adh" aria-hidden="true">
                              {Array.from({ length: p.per_week }, (_, i) => <i key={i} className={i < p.days_done ? "on" : ""} />)}
                            </div>
                            <span className="faint">
                              {p.days_done >= p.per_week ? t("physio.goal", { n: p.days_done }) : t("physio.days", { n: p.days_done, total: p.per_week })}
                            </span>
                          </>
                        ) : <span className="faint">–</span>}
                      </td>
                      <td className="hide-mobile">
                        {ago(p.days_since)}
                        {p.last_session && <div className="faint">{t("physio.score", { n: Math.round(p.last_session.avg_score) })}</div>}
                      </td>
                      <td className="hide-mobile"><Sparkline values={p.trend} /></td>
                      <td>
                        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                          {p.flags.length === 0 && <span className="chip chip-sarson">{t("status.ontrack")}</span>}
                          {p.flags.includes("missed") && <span className="chip chip-marigold">{t("status.missed")}</span>}
                          {p.flags.includes("alert") && <span className="chip chip-rani">{t("status.alert")}</span>}
                          {p.flags.includes("no_plan") && <span className="chip">{t("status.noplan")}</span>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <aside className="panel">
            <h2 style={{ fontSize: "var(--step-1)", marginBottom: 6 }}>{t("alerts.title")}</h2>
            {alerts.length === 0 ? <p className="muted">{t("alerts.none")}</p> : (
              <div>
                {alerts.map((a, i) => (
                  <div className="alert-item" key={a.id ?? `m${i}`}>
                    <AlertBar type={a.type} />
                    <div className="stack" style={{ "--gap": "4px" }}>
                      <strong>{a.name}</strong>
                      <span className="muted">{alertText(a)}</span>
                      <div className="row" style={{ gap: 8 }}>
                        <button className="btn btn-small btn-ghost" onClick={() => open(a.patient_id)}>{t("alerts.open")}</button>
                        {a.id && <button className="btn btn-small btn-ghost" onClick={() => resolve(a.id)}>{t("alerts.seen")}</button>}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </aside>
        </div>
      </main>
    </>
  );
}
