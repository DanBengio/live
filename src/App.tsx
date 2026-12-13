import { Routes, Route, Navigate } from 'react-router-dom'
import Home from './pages/Home'
import Editor from './pages/Editor'
import Host from './pages/Host'
import Screen from './pages/Screen'
import Ppt from './pages/Ppt'
import PptLinks from './pages/PptLinks'
import Addin from './pages/Addin'
import Coach from './pages/Coach'
import CoachPresenter from './pages/CoachPresenter'
import Adopt from './pages/Adopt'
import Team from './pages/Team'
import History from './pages/History'
import Join from './pages/Join'
import Participant from './pages/Participant'
import { IdeesHome, IdeesHost, IdeesJoin, IdeesPhone, IdeesScreen } from './pages/Idees'
import { ContestNew, ContestPilot, ContestQr, ContestScreen, ContestVote } from './pages/Contest'

export default function App() {
  return (
    <Routes>
      {/* page d'accueil = saisie du code (participants) ; l'espace animateur est à part */}
      {/* idees.meta-blob.com : l'accueil est celui de la Machine à idées */}
      <Route path="/" element={location.hostname.startsWith('idees.') ? <IdeesJoin /> : <Join />} />
      <Route path="/presentations" element={<Home />} />
      <Route path="/historique" element={<History />} />
      <Route path="/edit/:id" element={<Editor />} />
      <Route path="/host/:code" element={<Host />} />
      <Route path="/screen/:code" element={<Screen />} />
      <Route path="/ppt/:code/:slide" element={<Ppt />} />
      <Route path="/powerpoint/:id" element={<PptLinks />} />
      <Route path="/addin" element={<Addin />} />
      <Route path="/coach/:id" element={<Coach />} />
      <Route path="/coach/:id/presenter" element={<CoachPresenter />} />
      <Route path="/equipe/:id" element={<Team />} />
      <Route path="/adopter/:id" element={<Adopt />} />
      <Route path="/join" element={<Join />} />
      <Route path="/join/:code" element={<Join />} />
      <Route path="/p/:code" element={<Participant />} />
      <Route path="/v/nouveau" element={<ContestNew />} />
      <Route path="/v/:id" element={<ContestVote />} />
      <Route path="/v/:id/pilote" element={<ContestPilot />} />
      <Route path="/v/:id/ecran" element={<ContestScreen />} />
      <Route path="/v/:id/qr" element={<ContestQr />} />
      <Route path="/idees" element={<IdeesHome />} />
      <Route path="/idees/:id" element={<IdeesHost />} />
      <Route path="/i" element={<IdeesJoin />} />
      <Route path="/i/:code" element={<IdeesPhone />} />
      <Route path="/i/:code/ecran" element={<IdeesScreen />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
