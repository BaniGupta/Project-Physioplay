import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./auth";
import Login from "./screens/Login";
import Home from "./screens/Home";
import Play from "./screens/Play";
import Progress from "./screens/Progress";
import PhysioDashboard from "./screens/PhysioDashboard";
import PhysioPatient from "./screens/PhysioPatient";
import Prescribe from "./screens/Prescribe";

const homeFor = (user) => (user.role === "physio" ? "/physio" : "/home");

/** Only lets the right role in: patients play, physiotherapists prescribe. */
function Guard({ role, children }) {
  const { user, ready } = useAuth();
  if (!ready) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (role && user.role !== role) return <Navigate to={homeFor(user)} replace />;
  return children;
}

function Landing() {
  const { user, ready } = useAuth();
  if (!ready) return null;
  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to={homeFor(user)} replace />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/login" element={<Login />} />
      {/* patient */}
      <Route path="/home" element={<Guard role="patient"><Home /></Guard>} />
      <Route path="/play/:courseId/:exerciseId" element={<Guard role="patient"><Play /></Guard>} />
      <Route path="/progress" element={<Guard role="patient"><Progress /></Guard>} />
      {/* physiotherapist */}
      <Route path="/physio" element={<Guard role="physio"><PhysioDashboard /></Guard>} />
      <Route path="/physio/patients/new" element={<Guard role="physio"><Prescribe /></Guard>} />
      <Route path="/physio/patients/:id" element={<Guard role="physio"><PhysioPatient /></Guard>} />
      <Route path="/physio/patients/:id/plans/new" element={<Guard role="physio"><Prescribe /></Guard>} />
      <Route path="/physio/patients/:id/progress" element={<Guard role="physio"><Progress /></Guard>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
