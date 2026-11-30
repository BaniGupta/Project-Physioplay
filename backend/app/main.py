"""PhysioPlay — backend API.

Roles: the PHYSIO creates patients and prescribes their exercises (medical validation);
the PATIENT only logs in, picks an assigned exercise, chooses a game and plays.
Both see progress.

Run:  uvicorn app.main:app --reload --port 8000     (from the backend/ folder)
Docs: http://localhost:8000/docs
"""
import json
from datetime import date, datetime, timedelta
from typing import Dict, List, Optional

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from . import gamify
from .auth import current_user, fail, hash_pin, new_token, patient_user, physio_user
from .db import get_db, init_db, row, rows
from .ml import scorer
from .seed import seed

app = FastAPI(title="PhysioPlay API", version="4.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


@app.on_event("startup")
def startup():
    init_db()
    seed()
    loaded = scorer.load_models()
    print(f"[startup] ML models: {loaded or 'none yet — using rule-based scoring'}")


def now_iso():
    return datetime.now().isoformat(timespec="seconds")


# =================================================================== auth
class RegisterIn(BaseModel):
    name: str = Field(min_length=2, max_length=60)
    pin: str = Field(pattern=r"^\d{4}$")
    language: str = Field(default="en", pattern="^(en|hi|pa)$")


class LoginIn(BaseModel):
    name: str
    pin: str


class MeIn(BaseModel):
    language: str = Field(pattern="^(en|hi|pa)$")


def _user(uid):
    with get_db() as db:
        return row(db.execute("SELECT id, name, role, language FROM users WHERE id = ?", (uid,)))


@app.post("/auth/register")
def register(body: RegisterIn):
    """Only physiotherapists sign up themselves. Patient accounts are created by their physio."""
    name = body.name.strip()
    with get_db() as db:
        if row(db.execute("SELECT id FROM users WHERE name = ?", (name,))):
            fail(409, "name_taken", "That name is already taken. Add a surname or initial.")
        uid = db.execute("INSERT INTO users (name, pin_hash, role, language) VALUES (?, ?, 'physio', ?)",
                         (name, hash_pin(body.pin), body.language)).lastrowid
    return {"token": new_token(uid), "user": _user(uid)}


@app.post("/auth/login")
def login(body: LoginIn):
    with get_db() as db:
        u = row(db.execute("SELECT id, pin_hash FROM users WHERE name = ?", (body.name.strip(),)))
    if not u or u["pin_hash"] != hash_pin(body.pin):
        fail(401, "bad_login", "Name or PIN doesn't match. Check both and try again.")
    return {"token": new_token(u["id"]), "user": _user(u["id"])}


@app.get("/auth/me")
def me(user=Depends(current_user)):
    return user


@app.put("/auth/me")
def update_me(body: MeIn, user=Depends(current_user)):
    with get_db() as db:
        db.execute("UPDATE users SET language=? WHERE id=?", (body.language, user["id"]))
    return _user(user["id"])


@app.get("/exercises")
def exercises():
    with get_db() as db:
        return rows(db.execute("SELECT * FROM exercises"))


# =================================================================== helpers
def _exercise(db, ex_id):
    ex = row(db.execute("SELECT * FROM exercises WHERE id = ?", (ex_id,)))
    if not ex:
        fail(404, "exercise_unknown", "Unknown exercise.")
    return ex


def _my_course(db, course_id, patient_id):
    c = row(db.execute("SELECT * FROM courses WHERE id=? AND patient_id=?", (course_id, patient_id)))
    if not c:
        fail(404, "course_not_found", "Recovery plan not found.")
    return c


def _gami(db, pid):
    g = row(db.execute("SELECT * FROM gamification WHERE patient_id = ?", (pid,))) or \
        {"xp": 0, "streak": 0, "longest_streak": 0, "last_day": None, "freezes": 1}
    if g["last_day"]:
        gap = (date.today() - date.fromisoformat(g["last_day"])).days
        if gap > 2 or (gap == 2 and g["freezes"] == 0):
            g["streak"] = 0
    return {
        "xp": g["xp"], "level": gamify.level_for(g["xp"]),
        "level_progress": (g["xp"] % gamify.XP_PER_LEVEL) / gamify.XP_PER_LEVEL,
        "xp_to_next": gamify.XP_PER_LEVEL - g["xp"] % gamify.XP_PER_LEVEL,
        "streak": g["streak"], "longest_streak": g["longest_streak"], "freezes": g["freezes"],
    }


def _calendar(db, pid, days=28, course_id=None):
    start = date.today() - timedelta(days=days - 1)
    q = """SELECT date(started_at) d, COUNT(*) n FROM sessions
           WHERE patient_id=? AND ended_at IS NOT NULL AND date(started_at) >= ?"""
    args = [pid, start.isoformat()]
    if course_id:
        q += " AND course_id=?"
        args.append(course_id)
    counts = {r["d"]: r["n"] for r in rows(db.execute(q + " GROUP BY d", args))}
    out = []
    for i in range(days):
        d = (start + timedelta(days=i)).isoformat()
        out.append({"date": d, "sessions": counts.get(d, 0)})
    return out


def _course_summary(db, c):
    c = dict(c)
    ph = row(db.execute("SELECT name FROM users WHERE id=?", (c["physio_id"],)))
    c["physio_name"] = ph["name"] if ph else None
    c["exercises"] = [r["exercise_id"] for r in rows(db.execute(
        "SELECT exercise_id FROM plans WHERE course_id=? AND active=1", (c["id"],)))]
    c["sessions"] = db.execute("SELECT COUNT(*) FROM sessions WHERE course_id=? AND ended_at IS NOT NULL",
                               (c["id"],)).fetchone()[0]
    c["last_session"] = db.execute("SELECT MAX(started_at) FROM sessions WHERE course_id=? AND ended_at IS NOT NULL",
                                   (c["id"],)).fetchone()[0]
    return c


# =================================================================== patient: read-only view of the prescribed plans
@app.get("/courses")
def list_courses(user=Depends(patient_user)):
    with get_db() as db:
        cs = rows(db.execute("SELECT * FROM courses WHERE patient_id=? ORDER BY status='completed', started_at DESC",
                             (user["id"],)))
        return [_course_summary(db, c) for c in cs]


@app.get("/home")
def home(course_id: Optional[int] = None, user=Depends(patient_user)):
    pid = user["id"]
    today = date.today().isoformat()
    with get_db() as db:
        courses = [_course_summary(db, c) for c in rows(db.execute(
            "SELECT * FROM courses WHERE patient_id=? ORDER BY status='completed', started_at DESC", (pid,)))]
        active = [c for c in courses if c["status"] == "active"]
        course = next((c for c in courses if c["id"] == course_id), None) or (active[0] if active else None)
        plans = []
        if course:
            plans = rows(db.execute(
                """SELECT pl.*, e.body_area, e.camera_view, e.primary_angle, e.default_game
                   FROM plans pl JOIN exercises e ON e.id = pl.exercise_id
                   WHERE pl.course_id = ? AND pl.active = 1""", (course["id"],)))
            for p in plans:
                p["done_today"] = db.execute(
                    """SELECT COUNT(*) FROM sessions WHERE course_id=? AND exercise_id=?
                       AND ended_at IS NOT NULL AND date(started_at)=?""",
                    (course["id"], p["exercise_id"], today)).fetchone()[0]
                p["last"] = row(db.execute(
                    """SELECT best_rom, avg_score, stars FROM sessions WHERE course_id=? AND exercise_id=?
                       AND ended_at IS NOT NULL ORDER BY started_at DESC LIMIT 1""",
                    (course["id"], p["exercise_id"])))
        badges = rows(db.execute("SELECT badge, earned_at FROM badges WHERE patient_id=? ORDER BY earned_at DESC",
                                 (pid,)))
        return {"name": user["name"], "courses": courses, "course": course, "plans": plans,
                "gamification": _gami(db, pid), "calendar": _calendar(db, pid), "badges": badges}


def _progress(db, pid, course_id=None, physio_id=None):
    q = "SELECT * FROM courses WHERE patient_id=?"
    args = [pid]
    if physio_id:
        q += " AND physio_id=?"
        args.append(physio_id)
    courses = [_course_summary(db, c) for c in rows(db.execute(q + " ORDER BY status='completed', started_at DESC", args))]
    course = next((c for c in courses if c["id"] == course_id), None) or (courses[0] if courses else None)
    out = []
    if course:
        for p in rows(db.execute("SELECT * FROM plans WHERE course_id=? AND active=1", (course["id"],))):
            series = rows(db.execute(
                """SELECT date(started_at) date, best_rom, avg_score, stars, pain FROM sessions
                   WHERE course_id=? AND exercise_id=? AND ended_at IS NOT NULL ORDER BY started_at""",
                (course["id"], p["exercise_id"])))
            p["series"] = series
            p["first_rom"] = series[0]["best_rom"] if series else None
            p["best_rom"] = max((s["best_rom"] or 0 for s in series), default=None)
            out.append(p)
    return {"courses": courses, "course": course, "exercises": out,
            "calendar": _calendar(db, pid, 56), "gamification": _gami(db, pid)}


@app.get("/progress")
def progress(course_id: Optional[int] = None, user=Depends(patient_user)):
    with get_db() as db:
        return _progress(db, user["id"], course_id)


# =================================================================== calibration
class CalibrationIn(BaseModel):
    min_angle: float = Field(ge=0, le=180)
    max_angle: float = Field(ge=0, le=180)


@app.put("/courses/{course_id}/calibration/{exercise_id}")
def put_calibration(course_id: int, exercise_id: str, body: CalibrationIn, user=Depends(patient_user)):
    if body.max_angle - body.min_angle < 8:
        fail(422, "range_too_small", "The range is too small. Try the comfortable movement again, a little further.")
    with get_db() as db:
        _my_course(db, course_id, user["id"])
        db.execute("""INSERT INTO calibrations (course_id, exercise_id, min_angle, max_angle, updated_at)
                      VALUES (?, ?, ?, ?, datetime('now'))
                      ON CONFLICT(course_id, exercise_id)
                      DO UPDATE SET min_angle=excluded.min_angle, max_angle=excluded.max_angle,
                                    updated_at=excluded.updated_at""",
                   (course_id, exercise_id, body.min_angle, body.max_angle))
    return {"ok": True}


# =================================================================== sessions
class SessionIn(BaseModel):
    course_id: int
    exercise_id: str


class RepIn(BaseModel):
    rep_no: int
    frames: List[Dict[str, float]] = Field(min_length=3)
    flags: List[str] = []
    duration: float


class CompleteIn(BaseModel):
    pain: int = Field(ge=0, le=10)
    game: Optional[str] = None


def _session_ctx(db, session_id, pid):
    s = row(db.execute("SELECT * FROM sessions WHERE id=? AND patient_id=?", (session_id, pid)))
    if not s:
        fail(404, "session_not_found", "Session not found.")
    ex = _exercise(db, s["exercise_id"])
    plan = row(db.execute("SELECT * FROM plans WHERE course_id=? AND exercise_id=? AND active=1",
                          (s["course_id"], s["exercise_id"])))
    return s, ex, plan


@app.post("/sessions")
def start_session(body: SessionIn, user=Depends(patient_user)):
    with get_db() as db:
        course = _my_course(db, body.course_id, user["id"])
        if course["status"] != "active":
            fail(409, "course_finished", "This recovery plan is finished. Ask your physiotherapist for a new plan.")
        ex = _exercise(db, body.exercise_id)
        plan = row(db.execute("SELECT * FROM plans WHERE course_id=? AND exercise_id=? AND active=1",
                              (course["id"], ex["id"])))
        if not plan:
            fail(403, "not_assigned", "Your physiotherapist has not assigned this exercise.")
        cal = row(db.execute("SELECT * FROM calibrations WHERE course_id=? AND exercise_id=?", (course["id"], ex["id"])))
        sid = db.execute("INSERT INTO sessions (course_id, patient_id, exercise_id, started_at) VALUES (?, ?, ?, ?)",
                         (course["id"], user["id"], ex["id"], now_iso())).lastrowid
        return {"session_id": sid, "exercise": ex, "plan": plan, "calibration": cal,
                "side": course["side"] if course["side"] != "none" else "right",
                "model": scorer.loaded_models().get(ex["id"])}


@app.post("/sessions/{session_id}/reps")
def add_rep(session_id: int, body: RepIn, user=Depends(patient_user)):
    with get_db() as db:
        s, ex, plan = _session_ctx(db, session_id, user["id"])
        if s["ended_at"]:
            fail(409, "session_finished", "This session is already finished.")
        missing = scorer.missing_angles(ex["primary_angle"], body.frames)
        if missing:
            fail(422, "angles_missing", f"Frames are missing angles: {', '.join(missing)}")
        result = scorer.score_rep(ex, plan["target_rom"], body.frames, body.flags, body.duration)
        db.execute(
            """INSERT INTO reps (session_id, rep_no, rom, duration, form_flags, form_score, range_score,
                                 score, scored_by, p_galat, trace)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (session_id, body.rep_no, result["rom"], result["duration"], ",".join(body.flags),
             result["form_score"], result["range_score"], result["score"], result["scored_by"],
             result["p_galat"], json.dumps(result["trace"])))
        result.pop("trace")
        result["flags"] = body.flags
        return result


@app.post("/sessions/{session_id}/complete")
def complete_session(session_id: int, body: CompleteIn, user=Depends(patient_user)):
    pid = user["id"]
    with get_db() as db:
        s, ex, plan = _session_ctx(db, session_id, pid)
        if s["ended_at"]:
            fail(409, "session_finished", "This session is already finished.")
        reps = rows(db.execute("SELECT * FROM reps WHERE session_id=? ORDER BY rep_no", (session_id,)))
        scores = [r["score"] for r in reps]
        avg = sum(scores) / len(scores) if scores else 0
        best_rom = max((r["rom"] for r in reps), default=0)
        stars = gamify.stars_for(avg) if reps else 0
        xp = gamify.xp_for(scores) if reps else 0
        prev_best = db.execute(
            "SELECT MAX(best_rom) FROM sessions WHERE course_id=? AND exercise_id=? AND ended_at IS NOT NULL",
            (s["course_id"], ex["id"])).fetchone()[0]
        db.execute("""UPDATE sessions SET ended_at=?, pain=?, reps_done=?, avg_score=?, best_rom=?, stars=?,
                      xp_earned=?, game=? WHERE id=?""",
                   (now_iso(), body.pain, len(reps), round(avg, 1), best_rom, stars, xp, body.game, session_id))

        g = row(db.execute("SELECT * FROM gamification WHERE patient_id=?", (pid,)))
        level_before = gamify.level_for(g["xp"])
        if reps:
            g = gamify.update_streak(g, date.today())
            g["xp"] += xp
        db.execute("UPDATE gamification SET xp=?, streak=?, longest_streak=?, last_day=?, freezes=? WHERE patient_id=?",
                   (g["xp"], g["streak"], g["longest_streak"], g["last_day"], g["freezes"], pid))

        new_badges = []

        def award(b):
            if db.execute("INSERT OR IGNORE INTO badges (patient_id, badge) VALUES (?, ?)", (pid, b)).rowcount:
                new_badges.append(b)

        if reps:
            award("first_session")
            if g["streak"] >= 3:
                award("streak_3")
            if g["streak"] >= 7:
                award("streak_7")
            if len(scores) >= 5 and all(sc >= 85 for sc in scores):
                award("perfect_set")
            if prev_best is not None and best_rom > prev_best:
                award("new_best")
            if db.execute("SELECT COUNT(*) FROM sessions WHERE patient_id=? AND ended_at IS NOT NULL",
                          (pid,)).fetchone()[0] >= 10:
                award("ten_sessions")

        recent = rows(db.execute(
            """SELECT avg_score, best_rom, pain FROM sessions WHERE course_id=? AND exercise_id=?
               AND ended_at IS NOT NULL ORDER BY started_at DESC LIMIT 3""", (s["course_id"], ex["id"])))
        new_target, reason = gamify.next_target(plan, recent)
        if reason:
            db.execute("UPDATE plans SET target_rom=? WHERE id=?", (new_target, plan["id"]))
        if body.pain >= 6:
            db.execute("INSERT INTO alerts (course_id, patient_id, type, params) VALUES (?, ?, 'pain', ?)",
                       (s["course_id"], pid, json.dumps({"pain": body.pain, "exercise": ex["id"]})))
        if reason == "lowered":
            db.execute("INSERT INTO alerts (course_id, patient_id, type, params) VALUES (?, ?, 'target_lowered', ?)",
                       (s["course_id"], pid, json.dumps({"exercise": ex["id"], "target": new_target})))
        return {
            "reps": len(reps), "avg_score": round(avg, 1), "best_rom": best_rom, "stars": stars,
            "xp": xp, "total_xp": g["xp"], "level": gamify.level_for(g["xp"]),
            "level_up": gamify.level_for(g["xp"]) > level_before,
            "streak": g["streak"], "new_badges": new_badges,
            "previous_best": prev_best, "target": plan["target_rom"],
            "target_change": None if not reason else {"reason": reason, "new_target": new_target},
        }


# =================================================================== physio
class PlanItem(BaseModel):
    exercise_id: str
    reps: int = Field(ge=1, le=50)
    sets: int = Field(ge=1, le=10)
    target_rom: float = Field(ge=5, le=180)
    per_week: int = Field(default=5, ge=1, le=7)
    note: Optional[str] = Field(default=None, max_length=300)


class CourseIn(BaseModel):
    body_area: str = Field(pattern="^(shoulder|arm|leg|back)$")
    side: str = Field(pattern="^(left|right|none)$")
    description: str = Field(min_length=2, max_length=1000)
    baseline_pain: int = Field(ge=0, le=10)
    plans: List[PlanItem] = Field(min_length=1)


class PatientIn(BaseModel):
    name: str = Field(min_length=2, max_length=60)
    pin: str = Field(pattern=r"^\d{4}$")
    language: str = Field(default="en", pattern="^(en|hi|pa)$")
    course: CourseIn


class PlanEditIn(BaseModel):
    reps: int = Field(ge=1, le=50)
    sets: int = Field(ge=1, le=10)
    target_rom: float = Field(ge=5, le=180)
    max_rom: float = Field(ge=5, le=180)
    per_week: int = Field(ge=1, le=7)
    auto_progress: bool
    note: Optional[str] = Field(default=None, max_length=300)


class PinIn(BaseModel):
    pin: str = Field(pattern=r"^\d{4}$")


class KudosIn(BaseModel):
    message: str = Field(min_length=2, max_length=200)


def _alert_out(a):
    a = dict(a)
    a["params"] = json.loads(a.get("params") or "{}")
    return a


def _my_patient(db, physio_id, patient_id):
    p = row(db.execute("SELECT id, name, language, created_at FROM users WHERE id=? AND role='patient' AND physio_id=?",
                       (patient_id, physio_id)))
    if not p:
        fail(404, "patient_not_yours", "This patient is not on your list.")
    return p


def _physio_course(db, physio_id, course_id):
    c = row(db.execute("SELECT c.*, u.name patient_name FROM courses c JOIN users u ON u.id=c.patient_id "
                       "WHERE c.id=? AND c.physio_id=?", (course_id, physio_id)))
    if not c:
        fail(404, "course_not_yours", "This recovery plan is not on your list.")
    return c


def _insert_plan(db, course_id, item: PlanItem):
    ex = _exercise(db, item.exercise_id)
    if item.target_rom > ex["max_safe"]:
        fail(422, "target_above_max", "Target can't be above the safe maximum.")
    if row(db.execute("SELECT id FROM plans WHERE course_id=? AND exercise_id=? AND active=1", (course_id, ex["id"]))):
        fail(409, "plan_exists", "This exercise is already in the plan.")
    db.execute("""INSERT INTO plans (course_id, exercise_id, reps, sets, target_rom, max_rom, per_week, note)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
               (course_id, ex["id"], item.reps, item.sets, item.target_rom, ex["max_safe"], item.per_week,
                (item.note or "").strip() or None))


def _insert_course(db, patient_id, physio_id, body: CourseIn):
    if len({p.exercise_id for p in body.plans}) != len(body.plans):
        fail(409, "plan_exists", "This exercise is already in the plan.")
    cid = db.execute(
        "INSERT INTO courses (patient_id, physio_id, body_area, side, description, baseline_pain) VALUES (?, ?, ?, ?, ?, ?)",
        (patient_id, physio_id, body.body_area, body.side, body.description.strip(), body.baseline_pain)).lastrowid
    for item in body.plans:
        _insert_plan(db, cid, item)
    return cid


@app.get("/physio/overview")
def physio_overview(user=Depends(physio_user)):
    """Every patient of this physio, with their active plan, this week's practice and alerts."""
    week_start = (date.today() - timedelta(days=6)).isoformat()
    with get_db() as db:
        patients = rows(db.execute("SELECT id, name, language, created_at FROM users WHERE role='patient' AND physio_id=? "
                                   "ORDER BY name", (user["id"],)))
        for p in patients:
            c = row(db.execute("SELECT * FROM courses WHERE patient_id=? AND physio_id=? AND status='active' "
                               "ORDER BY started_at DESC LIMIT 1", (p["id"], user["id"])))
            p["course"] = _course_summary(db, c) if c else None
            last = row(db.execute(
                """SELECT started_at, avg_score FROM sessions WHERE patient_id=? AND ended_at IS NOT NULL
                   ORDER BY started_at DESC LIMIT 1""", (p["id"],)))
            p["last_session"] = last
            p["days_since"] = (date.today() - datetime.fromisoformat(last["started_at"]).date()).days if last else None
            p["days_done"] = db.execute(
                """SELECT COUNT(DISTINCT date(started_at)) FROM sessions
                   WHERE patient_id=? AND ended_at IS NOT NULL AND date(started_at) >= ?""",
                (p["id"], week_start)).fetchone()[0]
            p["per_week"] = db.execute("SELECT COALESCE(MAX(per_week),5) FROM plans WHERE course_id=? AND active=1",
                                       (c["id"],)).fetchone()[0] if c else None
            p["trend"] = [t["avg_score"] for t in reversed(rows(db.execute(
                """SELECT avg_score FROM sessions WHERE patient_id=? AND ended_at IS NOT NULL
                   ORDER BY started_at DESC LIMIT 8""", (p["id"],))))]
            p["open_alerts"] = db.execute("SELECT COUNT(*) FROM alerts WHERE patient_id=? AND resolved=0",
                                          (p["id"],)).fetchone()[0]
            p["flags"] = []
            if c and (p["days_since"] is None or p["days_since"] >= 3):
                p["flags"].append("missed")
            if p["open_alerts"]:
                p["flags"].append("alert")
            if not c:
                p["flags"].append("no_plan")
        alerts = [_alert_out(a) for a in rows(db.execute(
            """SELECT a.*, u.name FROM alerts a JOIN users u ON u.id=a.patient_id
               WHERE u.physio_id=? AND a.resolved=0 ORDER BY a.created_at DESC""", (user["id"],)))]
        for p in patients:
            if "missed" in p["flags"]:
                alerts.append({"id": None, "course_id": p["course"]["id"], "patient_id": p["id"], "name": p["name"],
                               "type": "missed", "params": {"days": p["days_since"]}, "created_at": None})
        return {"physio": user, "patients": patients, "alerts": alerts, "models": scorer.loaded_models()}


@app.post("/physio/patients")
def create_patient(body: PatientIn, user=Depends(physio_user)):
    """The physio makes the patient's login and prescribes the first recovery plan in one step."""
    name = body.name.strip()
    with get_db() as db:
        if row(db.execute("SELECT id FROM users WHERE name = ?", (name,))):
            fail(409, "name_taken", "That name is already taken. Add a surname or initial.")
        pid = db.execute("INSERT INTO users (name, pin_hash, role, physio_id, language) VALUES (?, ?, 'patient', ?, ?)",
                         (name, hash_pin(body.pin), user["id"], body.language)).lastrowid
        db.execute("INSERT INTO gamification (patient_id) VALUES (?)", (pid,))
        cid = _insert_course(db, pid, user["id"], body.course)
    return {"patient_id": pid, "course_id": cid}


@app.get("/physio/patients/{patient_id}")
def physio_patient(patient_id: int, course_id: Optional[int] = None, user=Depends(physio_user)):
    """Everything about one patient: all plans, the chosen plan's exercises, sessions, progress and alerts."""
    with get_db() as db:
        patient = _my_patient(db, user["id"], patient_id)
        prog = _progress(db, patient_id, course_id, physio_id=user["id"])
        course = prog["course"]
        plans, sessions, alerts = [], [], []
        if course:
            plans = rows(db.execute("""SELECT pl.*, e.max_safe, e.camera_view FROM plans pl
                                       JOIN exercises e ON e.id=pl.exercise_id
                                       WHERE pl.course_id=? AND pl.active=1""", (course["id"],)))
            for pl in plans:
                pl["series"] = next((x["series"] for x in prog["exercises"] if x["id"] == pl["id"]), [])
                pl["calibration"] = row(db.execute("SELECT * FROM calibrations WHERE course_id=? AND exercise_id=?",
                                                   (course["id"], pl["exercise_id"])))
            sessions = rows(db.execute(
                "SELECT * FROM sessions WHERE course_id=? AND ended_at IS NOT NULL ORDER BY started_at DESC LIMIT 40",
                (course["id"],)))
            alerts = [_alert_out(a) for a in rows(db.execute(
                "SELECT * FROM alerts WHERE course_id=? AND resolved=0 ORDER BY created_at DESC", (course["id"],)))]
        return {"patient": patient, "courses": prog["courses"], "course": course, "plans": plans,
                "sessions": sessions, "alerts": alerts, "gamification": prog["gamification"],
                "calendar": _calendar(db, patient_id, 28, course["id"] if course else None)}


@app.get("/physio/patients/{patient_id}/progress")
def physio_patient_progress(patient_id: int, course_id: Optional[int] = None, user=Depends(physio_user)):
    with get_db() as db:
        _my_patient(db, user["id"], patient_id)
        return _progress(db, patient_id, course_id, physio_id=user["id"])


@app.post("/physio/patients/{patient_id}/courses")
def physio_new_course(patient_id: int, body: CourseIn, user=Depends(physio_user)):
    with get_db() as db:
        _my_patient(db, user["id"], patient_id)
        return {"course_id": _insert_course(db, patient_id, user["id"], body)}


@app.put("/physio/patients/{patient_id}/pin")
def physio_reset_pin(patient_id: int, body: PinIn, user=Depends(physio_user)):
    with get_db() as db:
        _my_patient(db, user["id"], patient_id)
        db.execute("UPDATE users SET pin_hash=? WHERE id=?", (hash_pin(body.pin), patient_id))
        db.execute("DELETE FROM tokens WHERE user_id=?", (patient_id,))
    return {"ok": True}


@app.post("/physio/courses/{course_id}/complete")
def physio_complete_course(course_id: int, user=Depends(physio_user)):
    with get_db() as db:
        _physio_course(db, user["id"], course_id)
        db.execute("UPDATE courses SET status='completed', ended_at=? WHERE id=?", (now_iso(), course_id))
    return {"ok": True}


@app.post("/physio/courses/{course_id}/plans")
def physio_add_plan(course_id: int, body: PlanItem, user=Depends(physio_user)):
    with get_db() as db:
        c = _physio_course(db, user["id"], course_id)
        if c["status"] != "active":
            fail(409, "course_finished", "This recovery plan is finished.")
        _insert_plan(db, course_id, body)
    return {"ok": True}


@app.put("/physio/plans/{plan_id}")
def physio_update_plan(plan_id: int, body: PlanEditIn, user=Depends(physio_user)):
    with get_db() as db:
        pl = row(db.execute("SELECT * FROM plans WHERE id=?", (plan_id,)))
        if not pl:
            fail(404, "plan_not_found", "Exercise plan not found.")
        _physio_course(db, user["id"], pl["course_id"])
        ex = _exercise(db, pl["exercise_id"])
        if body.max_rom > ex["max_safe"]:
            fail(422, "max_above_safe", "The maximum can't be above the safe limit for this exercise.")
        if body.target_rom > body.max_rom:
            fail(422, "target_above_max", "Target can't be above the safe maximum.")
        db.execute("""UPDATE plans SET reps=?, sets=?, target_rom=?, max_rom=?, per_week=?, auto_progress=?, note=?
                      WHERE id=?""",
                   (body.reps, body.sets, body.target_rom, body.max_rom, body.per_week, int(body.auto_progress),
                    (body.note or "").strip() or None, plan_id))
    return {"ok": True}


@app.delete("/physio/plans/{plan_id}")
def physio_remove_plan(plan_id: int, user=Depends(physio_user)):
    """Takes the exercise off the patient's list (its history is kept)."""
    with get_db() as db:
        pl = row(db.execute("SELECT * FROM plans WHERE id=?", (plan_id,)))
        if not pl:
            fail(404, "plan_not_found", "Exercise plan not found.")
        _physio_course(db, user["id"], pl["course_id"])
        if db.execute("SELECT COUNT(*) FROM plans WHERE course_id=? AND active=1", (pl["course_id"],)).fetchone()[0] <= 1:
            fail(409, "last_exercise", "A plan needs at least one exercise.")
        db.execute("UPDATE plans SET active=0 WHERE id=?", (plan_id,))
    return {"ok": True}


@app.post("/physio/courses/{course_id}/kudos")
def physio_kudos(course_id: int, body: KudosIn, user=Depends(physio_user)):
    with get_db() as db:
        _physio_course(db, user["id"], course_id)
        db.execute("UPDATE courses SET kudos=?, kudos_at=datetime('now') WHERE id=?", (body.message.strip(), course_id))
    return {"ok": True}


@app.post("/physio/alerts/{alert_id}/resolve")
def physio_resolve_alert(alert_id: int, user=Depends(physio_user)):
    with get_db() as db:
        a = row(db.execute("SELECT * FROM alerts WHERE id=?", (alert_id,)))
        if not a:
            fail(404, "alert_not_found", "Alert not found.")
        _physio_course(db, user["id"], a["course_id"])
        db.execute("UPDATE alerts SET resolved=1 WHERE id=?", (alert_id,))
    return {"ok": True}


# =================================================================== ML models
@app.get("/models")
def models():
    return {"loaded": scorer.loaded_models()}


@app.post("/models/reload")
def reload_models():
    return {"loaded": scorer.load_models()}
