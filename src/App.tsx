import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Link, NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import { api, getUserId, setUserId } from './api';
import type { User } from './types';
import { Explore } from './pages/Explore';
import { Launch } from './pages/Launch';
import { CoinPage } from './pages/CoinPage';
import { Billfold } from './pages/Billfold';
import { Market } from './pages/Market';

interface Shell {
  user: User | null;
  users: User[];
  switchUser: (id: number) => void;
  toast: (message: string, kind?: 'ok' | 'err') => void;
  /** Bumped whenever the ledger changes, so pages know to refetch. */
  revision: number;
  refresh: () => void;
}

const ShellContext = createContext<Shell>(null!);
export const useShell = () => useContext(ShellContext);

export function App() {
  const [users, setUsers] = useState<User[]>([]);
  const [userId, setId] = useState(getUserId());
  const [revision, setRevision] = useState(0);
  const [note, setNote] = useState<{ message: string; kind: 'ok' | 'err' } | null>(null);

  useEffect(() => {
    api.users().then(setUsers).catch(() => setNote({ message: 'Cannot reach the server.', kind: 'err' }));
  }, []);

  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 3200);
    return () => clearTimeout(t);
  }, [note]);

  const toast = useCallback((message: string, kind: 'ok' | 'err' = 'ok') => setNote({ message, kind }), []);
  const refresh = useCallback(() => setRevision((r) => r + 1), []);

  const switchUser = useCallback((id: number) => {
    setUserId(id);
    setId(id);
    refresh();
  }, [refresh]);

  const user = users.find((u) => u.id === userId) || null;

  return (
    <ShellContext.Provider value={{ user, users, switchUser, toast, revision, refresh }}>
      <div className="min-h-full flex flex-col">
        <TopBar />
        <main className="flex-1 w-full max-w-[1400px] mx-auto px-6 py-8">
          <Routes>
            <Route path="/" element={<Explore />} />
            <Route path="/launch" element={<Launch />} />
            <Route path="/coin/:id" element={<CoinPage />} />
            <Route path="/market" element={<Market />} />
            <Route path="/wallet" element={<Billfold />} />
          </Routes>
        </main>
        {note && <div className={`toast toast--${note.kind}`}>{note.message}</div>}
      </div>
    </ShellContext.Provider>
  );
}

function TopBar() {
  const { user, users, switchUser } = useShell();
  const navigate = useNavigate();

  const link = ({ isActive }: { isActive: boolean }) =>
    `px-3 py-1.5 rounded-lg text-sm font-semibold transition ${
      isActive ? 'bg-brass-400/18 text-brass-300' : 'text-[#a9c0b3] hover:text-[#e8efe9]'
    }`;

  return (
    <header className="border-b border-brass-400/15 bg-felt-950/70 backdrop-blur sticky top-0 z-50">
      <div className="max-w-[1400px] mx-auto px-6 h-16 flex items-center gap-6">
        <Link to="/" className="text-xl font-bold tracking-tight text-brass-300 flex items-center gap-2">
          <span className="text-2xl">🃏</span> Cards
        </Link>

        <nav className="flex items-center gap-1">
          <NavLink to="/" className={link} end>Sets</NavLink>
          <NavLink to="/market" className={link}>Trading Post</NavLink>
          <NavLink to="/wallet" className={link}>My Binder</NavLink>
        </nav>

        <div className="flex-1" />

        <button className="btn btn-primary" onClick={() => navigate('/launch')}>
          Create
        </button>

        {/* No passwords -- it's a simulation, so you just pick who you are. */}
        <label className="flex items-center gap-2">
          <span className="label mb-0 hidden sm:block">Acting as</span>
          <select
            className="field w-auto py-1.5"
            value={user?.id ?? ''}
            onChange={(e) => switchUser(Number(e.target.value))}
          >
            {users.map((u) => (
              <option key={u.id} value={u.id}>{u.is_bot ? '🤖 ' : ''}@{u.handle}</option>
            ))}
          </select>
        </label>
      </div>
    </header>
  );
}
