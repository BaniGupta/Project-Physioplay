// One patient, seen by their physiotherapist: prescribed exercises (edit / add / remove), progress charts,
// sessions, alerts, encouragement, PIN reset and new recovery plans.
import { useCallback, useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { useT } from "../i18n";
import TopBar from "../components/TopBar";
import { RomChart } from "../components/Charts";
import { PracticeCalendar } from "../components/Pattern";
import { ExerciseArt } from "../components/ExerciseArt";
import { EXERCISE_IDS, courseLabel } from "../exercises";
import { AlertBar, useAlertText } from "./PhysioDashboard";

function PlanEditor({ plan, canRemove, onSaved }) {
  const { t, errText } = useT();
  const [f, setF] = useState({
    reps: plan.reps, sets: plan.sets, target_rom: plan.target_rom, max_rom: plan.max_rom,
    per_week: plan.per_week, auto_progress: !!plan.auto_progress, note: plan.note || "",
  });
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [confirm, setConfirm] = useState(false);
  const num = (k) => (e) => setF({ ...f, [k]: Number(e.target.value) });

  async function save(e) {
    e.preventDefault();
    setErr(""); setMsg("");
    try { await api.put(`/physio/plans/${plan.id}`, f); setMsg(t("plan.saved")); onSaved(); }
    catch (ex) { setErr(errText(ex)); }
  }
  async function remove() {
    try { await api.del(`/physio/plans/${plan.id}`); onSaved(); } catch (ex) { setErr(errText(ex)); }
  }

  const field = (key, label, min, max, hint) => (
    <div className="field">
      <label htmlFor={`${key}${plan.id}`}>{label}</label>
      <input id={`${key}${plan.id}`} className="input" type="number" min={min} max={max} value={f[key]} onChange={num(key)} />
      {hint && <span className="hint">{hint}</span>}
    </div>
  );

  return (
    <form onSubmit={save} className="stack" style={{ "--gap": "12px" }}>
      <div className="plan-form">
        {field("reps", t("plan.reps"), 1, 50)}
        {field("sets", t("plan.sets"), 1, 10)}
        {field("per_week", t("plan.week"), 1, 7)}
        {field("target_rom", t("plan.target"), 5, 180)}
        {field("max_rom", t("plan.max"), 5, plan.max_safe, t("rx.maxsafe", { n: plan.max_safe }))}
        <label className="row" style={{ alignSelf: "center", gap: 10, cursor: "pointer" }}>
          <input type="checkbox" checked={f.auto_progress} onChange={(e) => setF({ ...f, auto_progress: e.target.checked })}
            style={{ width: 22, height: 22 }} />
          <span>{t("plan.auto")}<br /><span className="faint">{t("plan.auto.hint")}</span></span>
        </label>
      </div>
      <div className="field">
        <label htmlFor={`note${plan.id}`}>{t("plan.note")}</label>
        <input id={`note${plan.id}`} className="input" maxLength={300} value={f.note} placeholder={t("plan.note.placeholder")}
          onChange={(e) => setF({ ...f, note: e.target.value })} />
      </div>
      {err && <div className="error" role="alert">{err}</div>}
      <div className="spread" style={{ flexWrap: "wrap" }}>
        <div className="row"><button className="btn btn-small">{t("plan.save")}</button>{msg && <span className="chip chip-sarson">{msg}</span>}</div>
        {canRemove && (confirm ? (
          <div className="row">
            <span className="faint">{t("plan.remove.confirm")}</span>
            <button type="button" className="btn btn-small" onClick={remove}>{t("plan.remove.yes")}</button>
            <button type="button" className="btn btn-small btn-ghost" onClick={() => setConfirm(false)}>{t("common.cancel")}</button>
          </div>
        ) : <button type="button" className="btn btn-small btn-ghost" onClick={() => setConfirm(true)}>{t("plan.remove")}</button>)}
      </div>
    </form>
  );
}

export default function PhysioPatient() {
  const { id } = useParams();
  const [search] = useSearchParams();
  const { t, fmtDate, errText } = useT();
  const alertText = useAlertText();
  const [data, setData] = useState(null);
  const [courseId, setCourseId] = useState(Number(search.get("course")) || null);
  const [kudos, setKudos] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [allSessions, setAllSessions] = useState(false);
  const [pin, setPin] = useState("");
  const [confirmFinish, setConfirmFinish] = useState(false);

  const load = useCallback(() => {
    api.get(`/physio/patients/${id}${courseId ? `?course_id=${courseId}` : ""}`).then(setData).catch((e) => setError(errText(e)));
  }, [id, courseId, errText]);
  useEffect(() => { load(); }, [load]);

  const say = (text) => { setNote(text); setError(""); };
  async function act(fn, okText) {
    try { await fn(); if (okText) say(okText); load(); } catch (ex) { setError(errText(ex)); }
  }

  if (error && !data) return <><TopBar /><main className="page"><div className="error">{error}</div></main></>;
  if (!data) return <><TopBar /><main className="page"><p className="muted">{t("common.loading")}</p></main></>;

  const { patient, courses, course: c, plans, sessions, alerts, gamification: g, calendar } = data;
  const first = patient.name.split(" ")[0];
  const isActive = c?.status === "active";
  const missing = EXERCISE_IDS.filter((e) => !plans.some((pl) => pl.exercise_id === e));
  const shown = allSessions ? sessions : sessions.slice(0, 8);

  return (
    <>
      <TopBar />
      <main className="page stack" style={{ "--gap": "26px" }}>
        <Link to="/physio" className="faint">{t("pc.back")}</Link>
        <div className="spread" style={{ flexWrap: "wrap", alignItems: "end" }}>
          <div className="stack" style={{ "--gap": "6px" }}>
            <h1>{patient.name}</h1>
            {c && <p className="muted" style={{ fontSize: "var(--step-1)" }}>{courseLabel(t, c)}</p>}
            {c && <p className="faint">{t("pc.started", { date: fmtDate(c.started_at, { day: "numeric", month: "long" }), pain: c.baseline_pain })}</p>}
          </div>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <span className="chip">{t("pc.streak", { n: g.streak })}</span>
            <span className="chip">{t("pc.level", { n: g.level })}</span>
            <Link to={`/physio/patients/${id}/progress`} className="btn btn-small btn-ghost">{t("pc.progress")}</Link>
            <Link to={`/physio/patients/${id}/plans/new`} className="btn btn-small btn-marigold">+ {t("pc.newplan")}</Link>
          </div>
        </div>

        {courses.length > 1 && (
          <nav className="course-tabs">
            {courses.map((x) => (
              <button key={x.id} className="course-tab" aria-pressed={c?.id === x.id} onClick={() => setCourseId(x.id)}>
                {courseLabel(t, x)}
                {x.status === "completed" && <span className="chip" style={{ marginLeft: 8 }}>{t("home.finished")}</span>}
              </button>
            ))}
          </nav>
        )}

        {error && <div className="error">{error}</div>}
        {note && <div className="chip chip-sarson" style={{ alignSelf: "start" }}>{note}</div>}

        {!c ? (
          <section className="empty stack" style={{ "--gap": "12px" }}>
            <p>{t("pc.noplan", { name: first })}</p>
            <div><Link to={`/physio/patients/${id}/plans/new`} className="btn btn-marigold">+ {t("pc.newplan")}</Link></div>
          </section>
        ) : (
          <>
            <blockquote className="their-words panel">
              <span className="faint">{t("pc.notes")}</span>
              <p>{c.description}</p>
            </blockquote>

            <div className="physio-grid">
              <div className="stack" style={{ "--gap": "20px" }}>
                {plans.map((pl) => (
                  <section key={pl.id} className="panel stack" style={{ "--gap": "16px" }}>
                    <div className="row" style={{ gap: 14 }}>
                      <ExerciseArt id={pl.exercise_id} size={56} />
                      <div>
                        <h2 style={{ fontSize: "var(--step-1)" }}>{t(`ex.${pl.exercise_id}.name`)}</h2>
                        <p className="faint">
                          {pl.calibration
                            ? t("pc.measured", { min: Math.round(pl.calibration.min_angle), max: Math.round(pl.calibration.max_angle) })
                            : t("pc.notmeasured")}
                        </p>
                      </div>
                    </div>
                    <RomChart series={pl.series} target={pl.target_rom} />
                    {isActive && <PlanEditor key={`${pl.id}-${pl.target_rom}`} plan={pl} canRemove={plans.length > 1} onSaved={load} />}
                  </section>
                ))}
                {isActive && missing.length > 0 && (
                  <section className="panel-flat row" style={{ flexWrap: "wrap" }}>
                    <span className="muted">{t("pc.add")}</span>
                    {missing.map((m) => (
                      <button key={m} className="btn btn-small btn-ghost"
                        onClick={() => act(() => api.get("/exercises").then((list) => {
                          const d = list.find((e) => e.id === m);
                          return api.post(`/physio/courses/${c.id}/plans`, { exercise_id: m, reps: d.default_reps, sets: 2, target_rom: d.default_target });
                        }))}>+ {t(`ex.${m}.name`)}</button>
                    ))}
                  </section>
                )}

                <section className="panel" style={{ overflowX: "auto" }}>
                  <h2 style={{ fontSize: "var(--step-1)", marginBottom: 8 }}>{t("pc.sessions.title")}</h2>
                  {sessions.length === 0 ? <p className="muted">{t("progress.none")}</p> : (
                    <table className="table">
                      <thead><tr>
                        <th>{t("pc.col.date")}</th><th>{t("pc.col.exercise")}</th><th>{t("pc.col.game")}</th><th>{t("pc.col.reps")}</th>
                        <th>{t("pc.col.score")}</th><th>{t("pc.col.range")}</th><th>{t("pc.col.pain")}</th>
                      </tr></thead>
                      <tbody>
                        {shown.map((s) => (
                          <tr key={s.id}>
                            <td>{fmtDate(s.started_at)}</td>
                            <td>{t(`ex.${s.exercise_id}.name`)}</td>
                            <td>{s.game ? t(`game.${s.game}`) : "–"}</td>
                            <td className="num">{s.reps_done}</td>
                            <td className="num">{Math.round(s.avg_score ?? 0)}</td>
                            <td className="num">{Math.round(s.best_rom ?? 0)}°</td>
                            <td>{s.pain >= 6 ? <span className="chip chip-rani">{s.pain}/10</span> : `${s.pain ?? "–"}/10`}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  {sessions.length > 8 && (
                    <button className="btn btn-small btn-ghost" style={{ marginTop: 12 }} onClick={() => setAllSessions(!allSessions)}>
                      {allSessions ? t("pc.showless") : t("pc.showall", { n: sessions.length })}
                    </button>
                  )}
                </section>
              </div>

              <aside className="stack" style={{ "--gap": "18px" }}>
                {alerts.length > 0 && (
                  <section className="panel">
                    <h2 style={{ fontSize: "var(--step-1)", marginBottom: 6 }}>{t("alerts.title")}</h2>
                    {alerts.map((a) => (
                      <div className="alert-item" key={a.id}>
                        <AlertBar type={a.type} />
                        <div className="stack" style={{ "--gap": "6px" }}>
                          <span>{alertText(a)}</span>
                          <button className="btn btn-small btn-ghost" onClick={() => act(() => api.post(`/physio/alerts/${a.id}/resolve`))}>{t("alerts.seen")}</button>
                        </div>
                      </div>
                    ))}
                  </section>
                )}
                <section className="panel stack" style={{ "--gap": "10px" }}>
                  <h2 style={{ fontSize: "var(--step-1)" }}>{t("pc.calendar")}</h2>
                  <PracticeCalendar days={calendar} />
                </section>
                {isActive && (
                  <form className="panel stack" style={{ "--gap": "10px" }}
                    onSubmit={(e) => { e.preventDefault(); act(() => api.post(`/physio/courses/${c.id}/kudos`, { message: kudos }).then(() => setKudos("")), t("pc.kudos.sent")); }}>
                    <h2 style={{ fontSize: "var(--step-1)" }}>{t("pc.kudos.title")}</h2>
                    <textarea className="input" rows={3} value={kudos} onChange={(e) => setKudos(e.target.value)} required minLength={2}
                      placeholder={t("pc.kudos.placeholder", { name: first })} />
                    <button className="btn btn-small btn-marigold">{t("pc.kudos.send", { name: first })}</button>
                  </form>
                )}
                <form className="panel stack" style={{ "--gap": "10px" }}
                  onSubmit={(e) => { e.preventDefault(); act(() => api.put(`/physio/patients/${id}/pin`, { pin }).then(() => setPin("")), t("pc.pin.done", { name: first })); }}>
                  <h2 style={{ fontSize: "var(--step-1)" }}>{t("pc.pin.title")}</h2>
                  <p className="faint">{t("pc.pin.hint")}</p>
                  <div className="row">
                    <input className="input pin-input" inputMode="numeric" maxLength={4} pattern="\d{4}" required value={pin}
                      aria-label={t("rx.pin")} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} style={{ maxWidth: 120 }} />
                    <button className="btn btn-small btn-ghost">{t("pc.pin.save")}</button>
                  </div>
                </form>
                {isActive && (
                  <section className="panel stack" style={{ "--gap": "10px" }}>
                    <h2 style={{ fontSize: "var(--step-1)" }}>{t("pc.finish.title")}</h2>
                    {confirmFinish ? (
                      <div className="stack" style={{ "--gap": "8px" }}>
                        <span>{t("pc.finish.confirm", { name: first })}</span>
                        <div className="row">
                          <button className="btn btn-small" onClick={() => act(() => api.post(`/physio/courses/${c.id}/complete`).then(() => setConfirmFinish(false)))}>{t("home.finish.yes")}</button>
                          <button className="btn btn-small btn-ghost" onClick={() => setConfirmFinish(false)}>{t("common.cancel")}</button>
                        </div>
                      </div>
                    ) : <button className="btn btn-small btn-ghost" onClick={() => setConfirmFinish(true)}>{t("pc.finish")}</button>}
                  </section>
                )}
              </aside>
            </div>
          </>
        )}
      </main>
    </>
  );
}
