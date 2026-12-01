# PhysioPlay — physio exercises as games

Patients do their physiotherapy exercises in front of a webcam. MediaPipe tracks the body, the joint angle moves a mini-game, and an ML model (or form rules) scores every rep..

**Two roles (medical validation):**
- **Physiotherapist** signs up, adds patients (name + PIN), and prescribes each patient's recovery plan: body area, side, diagnosis notes, and for every exercise the reps, sets, target range and an instruction. They can edit, add or remove exercises, finish a plan, start a new plan, reset a PIN, send encouragement, and see alerts (pain 6+, missed days, lowered target) and every patient's progress.
- **Patient** only logs in with the name and PIN from their physio, picks one of the prescribed exercises, chooses the game they like, and plays. They cannot add or change exercises. They see their own progress, streaks and badges.

- **Languages:** English, हिन्दी, ਪੰਜਾਬੀ (switch at the top right, saved per account)
- **Recovery plans:** one patient can have many plans (arm now, knee later). The physio starts and finishes them.
- **Body areas and exercises (7):** shoulder (raise to side, raise to front), elbow & arm (elbow bend), knee/hip/leg (mini squat, sit to stand, seated knee straightening), back (side bend)
- **Games (3):** Bird Flight, Hand Pump, Balloon Pop. Every game works with every exercise; the patient picks one before playing.
- **Camera checks before counting:** stand side-on or facing the camera (as the exercise needs), the plan's side towards the camera, and the right arm. Reps are not counted until this is right, and the screen says what to fix.
- **Named mistakes:** body leaning, elbow bent, upper arm moving, chest dropping, too fast, not reaching the goal. Shown live, after every rep, and as tips on the result screen.

🌐 **Live Demo:** [PhysioPlay](https://project-physioplay.vercel.app/home)

🖥️ **Backend API:** https://physioplay-backend.onrender.com

## Run it (Mac)

Backend (first time):
```bash
cd backend
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Frontend (first time), in a second terminal:
```bash
cd frontend
npm install
npm run dev
```
Open http://localhost:5173 in Chrome.

Next times: only `source venv/bin/activate && uvicorn app.main:app --reload --port 8000` in backend and `npm run dev` in frontend.

The first start creates `backend/physioplay.db` with demo data. Delete that file to start fresh (an older database from a previous version is rebuilt automatically). Fonts are bundled, so the app works offline (the pose model file, about 9 MB, is downloaded by the browser once).

## Demo accounts

| Name | PIN | Role | What you see |
|---|---|---|---|
| Dr. Simran Kaur | 1234 | Physiotherapist | 3 patients, a pain alert, "+ Add patient" |
| Dr. Arjun Mehta | 5678 | Physiotherapist | No patients yet (try adding one) |
| Riya Sharma | 1111 | Patient | Elbow plan, 24-day streak, message from physio |
| Aman Gill | 2222 | Patient | Left shoulder plan |
| Harjeet Singh | 3333 | Patient | Finished arm plan + active left knee plan |

The first time you play an exercise, the app measures YOUR comfortable range (calibration). Balloons, hoops and the goal line are placed inside that range.

No camera? Choose "Demo mode" on the play screen (hold Space or use Auto-play).

## ML models

Put the exported files (`*_gru.keras` + `*_meta.json`) in `backend/models/`. The GRU models cover elbow flexion, shoulder abduction and shoulder flexion. Leg and back exercises are scored by form rules until a model for them is added. Check loaded models at http://localhost:8000/models.

## Tests

```bash
cd frontend && npm test
```
Checks the angle maths, side/front detection, wrong side / wrong arm warnings, named mistakes and rep counting with made-up skeletons.

## Project layout

```
backend/app/main.py      API (auth, patient play + progress, physio: patients, prescriptions, alerts)
backend/app/db.py        SQLite tables
backend/app/seed.py      exercises + demo data
backend/app/ml/          features + scorer (ML or rules)
backend/app/gamify.py    XP, levels, streaks, badges
frontend/src/i18n/       en.js, hi.js, pa.js
frontend/src/screens/    Login, Home, Play, Progress (patient) · PhysioDashboard, PhysioPatient, Prescribe (physio)
frontend/src/games/      BirdFlight, HandPump, BalloonPop (Phaser)
frontend/src/pose/       MediaPipe tracking + joint angles
frontend/src/engine/     rep counting, posture + form checks
frontend/tests/          logic tests (npm test)
```
