import { Navigate, Route, Routes } from "react-router-dom";
import Layout from "./components/Layout.jsx";
import Dashboard from "./pages/Dashboard.jsx";
import Notes from "./pages/Notes.jsx";
import Ledger from "./pages/Ledger.jsx";
import Health from "./pages/Health.jsx";
import Invest from "./pages/Invest.jsx";
import Property from "./pages/Property.jsx";
import Travel from "./pages/Travel.jsx";
import MediaPosts from "./pages/MediaPosts.jsx";
import MediaPillars from "./pages/MediaPillars.jsx";
import MediaAnalytics from "./pages/MediaAnalytics.jsx";
import WorkVendors from "./pages/WorkVendors.jsx";
import Pricing from "./pages/Pricing.jsx";
import News from "./pages/News.jsx";
import Games from "./pages/Games.jsx";
import Agents from "./pages/Agents.jsx";
import Settings from "./pages/Settings.jsx";
import Login from "./pages/Login.jsx";
import SharedTrip from "./pages/SharedTrip.jsx";

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      {/* 旅程分享連結：不用登入、不套側邊欄 */}
      <Route path="/share/trip/:token" element={<SharedTrip />} />
      <Route element={<Layout />}>
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/notes" element={<Notes />} />
        {/* 舊的「待辦」改成記事本；舊網址導過去 */}
        <Route path="/todos" element={<Navigate to="/notes" replace />} />
        <Route path="/ledger" element={<Ledger />} />
        <Route path="/health" element={<Health />} />
        <Route path="/invest" element={<Invest />} />
        <Route path="/property" element={<Property />} />
        <Route path="/travel" element={<Travel />} />
        <Route path="/travel/:id" element={<Travel />} />
        <Route path="/media" element={<Navigate to="/media/posts" replace />} />
        <Route path="/media/posts" element={<MediaPosts />} />
        <Route path="/media/pillars" element={<MediaPillars />} />
        <Route path="/media/analytics" element={<MediaAnalytics />} />
        <Route path="/work/vendors" element={<WorkVendors />} />
        <Route path="/pricing" element={<Pricing />} />
        <Route path="/news" element={<News />} />
        <Route path="/games" element={<Games />} />
        <Route path="/agents" element={<Agents />} />
        <Route path="/settings" element={<Settings />} />
      </Route>
    </Routes>
  );
}
