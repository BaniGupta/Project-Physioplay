// The physiotherapist prescribes a recovery plan.
//   /physio/patients/new            -> create the patient's login + the first plan
//   /physio/patients/:id/plans/new  -> a new plan for an existing patient (e.g. knee after an arm plan)
// For every exercise the physio sets reps, sets, target range and an instruction (medical validation).
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api/client";
import { LANGS, useT } from "../i18n";
import TopBar from "../components/TopBar";
import { AreaArt, ExerciseArt } from "../components/ExerciseArt";
import { AREAS, EXERCISE_IDS, EXERCISES, exercisesFor } from "../exercises";

const MAX_TEXT = 1000;

export default function Prescribe() {
  const { t, errText } = useT();
  const nav = useNavigate();
  const { id: patientId } = useParams();          // set when adding a plan for an existing patient
  const isNew = !patientId;

  const [defaults, setDefaults] = useState({});   // exercise id -> { default_target, max_safe, default_reps }
  const [patientName, setPatientName] = useState("");
  const [name, setName] = useState("");
  const [pin, setPin] = useState("");
  const [language, setLanguage] = useState("hi");
  const [area, setArea] = useState(null);
  const [side, setSide] = useState("right");
  const [description, setDescription] = useState("");
  const [pain, setPain] = useState(3);
  const [items, setItems] = useState({});         // exercise id -> { reps, sets, target_rom, note }
  const [showAll, setShowAll] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get("/exercises").then((list) => setDefaults(Object.fromEntries(list.map((e) => [e.id, e])))).catch(() => {});
    if (patientId) api.get(`/physio/patients/${patientId}`).then((d) => setPatientName(d.patient.name)).catch((e) => setError(errText(e)));
  }, [patientId, errText]);

  const itemFor = (id) => {
    const d = defaults[id] || {};
    return { reps: d.default_reps || 10, sets: 2, target_rom: d.default_target || 60, note: "" };
  };

  function chooseArea(a) {
    setArea(a);
    setItems(Object.fromEntries(exercisesFor(a).map((id) => [id, itemFor(id)])));
    setSide(a === "back" ? "none" : side === "none" ? "right" : side);
    setShowAll(false);
  }

  const list = useMemo(() => {
    if (!area) return [];
    const own = exercisesFor(area);
    return showAll ? [...own, ...EXERCISE_IDS.filter((x) => !own.includes(x))] : own;
  }, [area, showAll]);

  const toggle = (id) => setItems((cur) => {
    const next = { ...cur };
    if (next[id]) delete next[id]; else next[id] = itemFor(id);
    return next;
  });
  const setItem = (id, key, value) => setItems((cur) => ({ ...cur, [id]: { ...cur[id], [key]: value } }));

  async function submit(e) {
    e.preventDefault();
    if (isNew && name.trim().length < 2) { setError(t("rx.err.name")); return; }
    if (isNew && !/^\d{4}$/.test(pin)) { setError(t("rx.err.pin")); return; }
    if (!area) { setError(t("setup.err.area")); return; }
    if (description.trim().length < 2) { setError(t("rx.err.notes")); return; }
    const plans = Object.entries(items).map(([exercise_id, v]) => ({
      exercise_id, reps: Number(v.reps), sets: Number(v.sets), target_rom: Number(v.target_rom), note: v.note || null,
    }));
    if (!plans.length) { setError(t("setup.err.exercise")); return; }
    const bad = plans.find((p) => defaults[p.exercise_id] && p.target_rom > defaults[p.exercise_id].max_safe);
    if (bad) { setError(t("rx.err.target", { ex: t(`ex.${bad.exercise_id}.name`), max: defaults[bad.exercise_id].max_safe })); return; }

    const course = { body_area: area, side, description: description.trim(), baseline_pain: pain, plans };
    setBusy(true); setError("");
    try {
      if (isNew) {
        const r = await api.post("/physio/patients", { name: name.trim(), pin, language, course });
        nav(`/physio/patients/${r.patient_id}`);
      } else {
        const r = await api.post(`/physio/patients/${patientId}/courses`, course);
        nav(`/physio/patients/${patientId}?course=${r.course_id}`);
      }
    } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  }

  return (
    <>
      <TopBar />
      <main className="page page-narrow">
        <form className="stack" style={{ "--gap": "30px" }} onSubmit={submit}>
          <div className="stack" style={{ "--gap": "8px" }}>
            <Link to={isNew ? "/physio" : `/physio/patients/${patientId}`} className="faint">{t("common.cancel")}</Link>
            <h1>{isNew ? t("rx.title.new") : t("rx.title.plan", { name: patientName })}</h1>
            <p className="muted">{isNew ? t("rx.sub.new") : t("rx.sub.plan")}</p>
          </div>

          {isNew && (
            <section className="panel stack" style={{ "--gap": "16px" }}>
              <h2 style={{ fontSize: "var(--step-1)" }}>{t("rx.login")}</h2>
              <div className="field">
                <label htmlFor="pname">{t("rx.name")}</label>
                <input id="pname" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" />
              </div>
              <div className="field">
                <label htmlFor="ppin">{t("rx.pin")}</label>
                <input id="ppin" className="input pin-input" inputMode="numeric" maxLength={4} value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} autoComplete="off" />
                <span className="hint">{t("rx.pin.hint")}</span>
              </div>
              <fieldset className="field">
                <legend className="label-text">{t("rx.language")}</legend>
                <div className="choice-grid">
                  {LANGS.map((l) => (
                    <button type="button" key={l.code} className="choice" aria-pressed={language === l.code} onClick={() => setLanguage(l.code)}>
                      <strong>{l.label}</strong>
                    </button>
                  ))}
                </div>
              </fieldset>
            </section>
          )}

          <fieldset className="field">
            <legend className="label-text">{t("rx.area")}</legend>
            <div className="area-grid">
              {AREAS.map((a) => (
                <button type="button" key={a} className="choice area-choice" aria-pressed={area === a} onClick={() => chooseArea(a)}>
                  <AreaArt area={a} size={56} />
                  <span><strong>{t(`area.${a}`)}</strong><span className="faint">{t(`area.${a}.hint`)}</span></span>
                </button>
              ))}
            </div>
          </fieldset>

          {area && area !== "back" && (
            <fieldset className="field">
              <legend className="label-text">{t("rx.side")}</legend>
              <div className="choice-grid">
                {["left", "right"].map((s) => (
                  <button type="button" key={s} className="choice" aria-pressed={side === s} onClick={() => setSide(s)}>
                    <strong>{t(`side.${s}`)}</strong>
                  </button>
                ))}
              </div>
            </fieldset>
          )}

          <div className="field">
            <label htmlFor="desc">{t("rx.notes")}</label>
            <span className="hint">{t("rx.notes.hint")}</span>
            <textarea id="desc" className="input" rows={5} maxLength={MAX_TEXT} value={description}
              placeholder={t("rx.notes.placeholder")} onChange={(e) => setDescription(e.target.value)} />
            <span className="hint" style={{ textAlign: "right" }}>{t("setup.chars", { n: description.length })}</span>
          </div>

          <fieldset className="field">
            <legend className="label-text">{t("rx.pain")}</legend>
            <div className="pain-scale" role="group">
              {Array.from({ length: 11 }, (_, i) => (
                <button type="button" key={i} aria-pressed={pain === i} onClick={() => setPain(i)}>{i}</button>
              ))}
            </div>
          </fieldset>

          {area && (
            <fieldset className="field">
              <legend className="label-text">{t("rx.exercises")}</legend>
              <span className="hint">{t("rx.exercises.hint")}</span>
              <div className="stack" style={{ "--gap": "12px", marginTop: 6 }}>
                {list.map((id) => {
                  const on = !!items[id];
                  const max = defaults[id]?.max_safe;
                  return (
                    <div key={id} className={`rx-exercise ${on ? "on" : ""}`}>
                      <button type="button" className="choice exercise-choice" aria-pressed={on} onClick={() => toggle(id)}>
                        <ExerciseArt id={id} size={60} />
                        <span>
                          <strong>{t(`ex.${id}.name`)}</strong>
                          <span className="faint">{t(`area.${EXERCISES[id].area}`)} · {t(`camera.${defaults[id]?.camera_view || "side"}`)}</span>
                        </span>
                        <span className="check" aria-hidden="true">{on ? "✓" : ""}</span>
                      </button>
                      {on && (
                        <div className="rx-settings">
                          <div className="plan-form">
                            <div className="field">
                              <label htmlFor={`r${id}`}>{t("plan.reps")}</label>
                              <input id={`r${id}`} className="input" type="number" min={1} max={50} value={items[id].reps}
                                onChange={(e) => setItem(id, "reps", e.target.value)} />
                            </div>
                            <div className="field">
                              <label htmlFor={`s${id}`}>{t("plan.sets")}</label>
                              <input id={`s${id}`} className="input" type="number" min={1} max={10} value={items[id].sets}
                                onChange={(e) => setItem(id, "sets", e.target.value)} />
                            </div>
                            <div className="field">
                              <label htmlFor={`t${id}`}>{t("plan.target")}</label>
                              <input id={`t${id}`} className="input" type="number" min={5} max={max || 180} value={items[id].target_rom}
                                onChange={(e) => setItem(id, "target_rom", e.target.value)} />
                              {max && <span className="hint">{t("rx.maxsafe", { n: max })}</span>}
                            </div>
                          </div>
                          <div className="field">
                            <label htmlFor={`n${id}`}>{t("plan.note")}</label>
                            <input id={`n${id}`} className="input" maxLength={300} value={items[id].note}
                              placeholder={t("plan.note.placeholder")} onChange={(e) => setItem(id, "note", e.target.value)} />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              <button type="button" className="link-btn" onClick={() => setShowAll(!showAll)}>
                {showAll ? t("setup.showless") : t("setup.showall")}
              </button>
            </fieldset>
          )}

          {error && <div className="error" role="alert">{error}</div>}
          <button className="btn btn-marigold btn-block" disabled={busy}>
            {busy ? t("setup.saving") : isNew ? t("rx.submit.new") : t("rx.submit.plan")}
          </button>
        </form>
      </main>
    </>
  );
}
