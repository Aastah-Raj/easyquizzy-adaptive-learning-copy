// import MobileShell from "@/components/MobileShell";
// import RequireAuth from "@/components/RequireAuth";
// import { Toaster as Sonner } from "@/components/ui/sonner";
// import { Toaster } from "@/components/ui/toaster";
// import { TooltipProvider } from "@/components/ui/tooltip";
// import { AuthProvider } from "@/hooks/useAuth";
// import AdminAds from "@/pages/admin/AdminAds";
// import AdminCohorts from "@/pages/admin/AdminCohorts";
// import AdminGenerate from "@/pages/admin/AdminGenerate";
// import AdminInsights from "@/pages/admin/AdminInsights";
// import AdminPlans from "@/pages/admin/AdminPlans";
// import AdminRecommendations from "@/pages/admin/AdminRecommendations";
// import Battle from "@/pages/app/Battle";
// import ExamResults from "@/pages/app/ExamResults";
// import ExamRunner from "@/pages/app/ExamRunner";
// import GK from "@/pages/app/GK";
// import Home from "@/pages/app/Home";
// import Leaderboard from "@/pages/app/Leaderboard";
// import Multiplayer from "@/pages/app/Multiplayer";
// import Practice from "@/pages/app/Practice";
// import Pricing from "@/pages/app/Pricing";
// import Profile from "@/pages/app/Profile";
// import Auth from "@/pages/Auth";
// import Landing from "@/pages/Landing";
// import NotFound from "@/pages/NotFound";
// import Onboarding from "@/pages/Onboarding";
// import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
// import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

// const queryClient = new QueryClient();

// const App = () => (
//   <QueryClientProvider client={queryClient}>
//     <TooltipProvider>
//       <Toaster />
//       <Sonner />
//       <BrowserRouter>
//         <AuthProvider>
//           <Routes>
//             <Route path="/" element={<Landing />} />
//             <Route path="/auth" element={<Auth />} />
//             <Route path="/auth/callback" element={<Auth />} />
//             <Route
//               path="/onboarding"
//               element={
//                 <RequireAuth>
//                   <Onboarding />
//                 </RequireAuth>
//               }
//             />
//             <Route
//               path="/app"
//               element={
//                 <RequireAuth>
//                   <MobileShell />
//                 </RequireAuth>
//               }
//             >
//               <Route index element={<Home />} />
//               <Route path="practice" element={<Practice />} />
//               <Route path="gk" element={<GK />} />
//               <Route path="multiplayer" element={<Multiplayer />} />
//               <Route path="profile" element={<Profile />} />
//               <Route path="leaderboard" element={<Leaderboard />} />
//               <Route path="pricing" element={<Pricing />} />
              
//             </Route>
//             <Route
//               path="/app/exam/:attemptId"
//               element={
//                 <RequireAuth>
//                   <ExamRunner />
//                 </RequireAuth>
//               }
//             />
//             <Route
//               path="/app/results/:attemptId"
//               element={
//                 <RequireAuth>
//                   <ExamResults />
//                 </RequireAuth>
//               }
//             />
//             <Route
//               path="/app/battle/:roomId"
//               element={
//                 <RequireAuth>
//                   <Battle />
//                 </RequireAuth>
//               }
//             />
//             <Route
//               path="/admin/generate"
//               element={
//                 <RequireAuth>
//                   <AdminGenerate />
//                 </RequireAuth>
//               }
//             />
//             <Route
//               path="/admin/insights"
//               element={
//                 <RequireAuth>
//                   <AdminInsights />
//                 </RequireAuth>
//               }
//             />
//             <Route
//               path="/admin/plans"
//               element={
//                 <RequireAuth>
//                   <AdminPlans />
//                 </RequireAuth>
//               }
//             />
//             <Route
//               path="/admin/cohorts"
//               element={
//                 <RequireAuth>
//                   <AdminCohorts />
//                 </RequireAuth>
//               }
//             />
//             <Route
//               path="/admin/ads"
//               element={
//                 <RequireAuth>
//                   <AdminAds />
//                 </RequireAuth>
//               }
//             />
//             <Route
//               path="/admin/recommendations"
//               element={
//                 <RequireAuth>
//                   <AdminRecommendations />
//                 </RequireAuth>
//               }
//             />
//             <Route path="/index" element={<Navigate to="/" replace />} />
//             <Route path="*" element={<NotFound />} />
//           </Routes>
//         </AuthProvider>
//       </BrowserRouter>
//     </TooltipProvider>
//   </QueryClientProvider>
// );

// export default App;




import MobileShell from "@/components/MobileShell";
import RequireAuth from "@/components/RequireAuth";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider } from "@/hooks/useAuth";
import Battle from "@/pages/app/Battle";
import ExamResults from "@/pages/app/ExamResults";
import ExamRunner from "@/pages/app/ExamRunner";
import GK from "@/pages/app/GK";
import Home from "@/pages/app/Home";
import Leaderboard from "@/pages/app/Leaderboard";
import Multiplayer from "@/pages/app/Multiplayer";
import Practice from "@/pages/app/Practice";
import Pricing from "@/pages/app/Pricing";
import Profile from "@/pages/app/Profile";
import Auth from "@/pages/Auth";
import Landing from "@/pages/Landing";
import NotFound from "@/pages/NotFound";
import Onboarding from "@/pages/Onboarding";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

const queryClient = new QueryClient();

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <AuthProvider>
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/auth" element={<Auth />} />
            <Route path="/auth/callback" element={<Auth />} />
            <Route path="/onboarding" element={<RequireAuth><Onboarding /></RequireAuth>} />
            <Route path="/app" element={<RequireAuth><MobileShell /></RequireAuth>}>
              <Route index element={<Home />} />
              <Route path="practice" element={<Practice />} />
              <Route path="gk" element={<GK />} />
              <Route path="multiplayer" element={<Multiplayer />} />
              <Route path="profile" element={<Profile />} />
              <Route path="leaderboard" element={<Leaderboard />} />
              <Route path="pricing" element={<Pricing />} />
            </Route>
            <Route path="/app/exam/:attemptId" element={<RequireAuth><ExamRunner /></RequireAuth>} />
            <Route path="/app/results/:attemptId" element={<RequireAuth><ExamResults /></RequireAuth>} />
            <Route path="/app/battle/:roomId" element={<RequireAuth><Battle /></RequireAuth>} />
            <Route path="/index" element={<Navigate to="/" replace />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </AuthProvider>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;