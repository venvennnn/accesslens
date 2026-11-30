import { Route, Routes } from "react-router-dom";
import { DebugPanel } from "./components/DebugPanel";
import { Citizen } from "./pages/Citizen";
import { Landing } from "./pages/Landing";
import { Planner } from "./pages/Planner";
import { Smoke } from "./pages/Smoke";

export function App() {
  return (
    <>
      <a className="skip" href="#content">Skip to content</a>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/app" element={<Citizen />} />
        <Route path="/planner" element={<Planner />} />
        <Route path="/smoke" element={<Smoke />} />
      </Routes>
      <DebugPanel />
    </>
  );
}
