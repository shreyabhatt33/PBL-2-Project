/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { 
  LayoutDashboard, 
  Search, 
  CheckCircle2, 
  UserCircle, 
  Rocket, 
  Zap, 
  Flame, 
  Plus, 
  ArrowRight, 
  FileText, 
  Mic2, 
  Trophy,
  Loader2,
  BrainCircuit,
  MessageSquare,
  LogOut,
  LogIn
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  ResponsiveContainer, 
  AreaChart, 
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip
} from 'recharts';
import { cn } from '@/src/lib/utils';
import { 
  analyzeSkills, 
  generateDailyTasks, 
  getMockInterviewFeedback, 
  type DailyTask, 
  type SkillGapResult 
} from '@/src/lib/gemini';
import { 
  auth, 
  db, 
  handleFirestoreError, 
  OperationType 
} from '@/src/lib/firebase';
import { 
  onAuthStateChanged, 
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  type User
} from 'firebase/auth';
import { 
  doc, 
  setDoc, 
  onSnapshot, 
  updateDoc, 
  collection, 
  writeBatch,
  serverTimestamp,
  type Unsubscribe
} from 'firebase/firestore';

// --- Types & Constants ---

type View = 'dashboard' | 'scanner' | 'tasks' | 'interview' | 'portfolio';

interface AppState {
  view: View;
  streak: number;
  totalPoints: number;
  skillsData: SkillGapResult | null;
  tasks: DailyTask[];
  isScanning: boolean;
  history: { day: string, points: number }[];
}

const STORAGE_KEY = 'apex_career_v1';

const INITIAL_HISTORY = [
  { day: 'Mon', points: 120 },
  { day: 'Tue', points: 150 },
  { day: 'Wed', points: 200 },
  { day: 'Thu', points: 180 },
  { day: 'Fri', points: 250 },
  { day: 'Sat', points: 300 },
  { day: 'Sun', points: 280 },
];

// --- Main Component ---

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [state, setState] = useState<AppState>({
    view: 'dashboard',
    streak: 0,
    totalPoints: 0,
    skillsData: null,
    tasks: [],
    isScanning: false,
    history: INITIAL_HISTORY
  });

  const [resumeInput, setResumeInput] = useState('');
  const [interviewAnswer, setInterviewAnswer] = useState('');
  const [interviewFeedback, setInterviewFeedback] = useState<{ score: number, feedback: string, modelAnswer: string } | null>(null);
  const [isAiLoading, setIsAiLoading] = useState(false);

  // Auth Modal State
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [isSignUp, setIsSignUp] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Auth Listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setIsAuthReady(true);
    });
    return () => unsub();
  }, []);

  // Data Sync (Firestore to Local State)
  useEffect(() => {
    if (!user) {
      // If not logged in, clear state or use local defaults if preferred
      // For now, let's reset to defaults when logged out
      setState(s => ({ ...s, skillsData: null, tasks: [], streak: 0, totalPoints: 0 }));
      return;
    }

    const userDocRef = doc(db, 'users', user.uid);
    const tasksCollRef = collection(db, 'users', user.uid, 'tasks');

    const unsubProfile = onSnapshot(userDocRef, (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        setState(s => ({
          ...s,
          streak: data.streak || 0,
          totalPoints: data.totalPoints || 0,
          skillsData: data.skillsData || null
        }));
      }
    }, (err) => handleFirestoreError(err, OperationType.GET, `users/${user.uid}`));

    const unsubTasks = onSnapshot(tasksCollRef, (snap) => {
      const tasksData = snap.docs.map(d => d.data() as DailyTask);
      setState(s => ({ ...s, tasks: tasksData }));
    }, (err) => handleFirestoreError(err, OperationType.GET, `users/${user.uid}/tasks`));

    return () => {
      unsubProfile();
      unsubTasks();
    };
  }, [user]);

  const setView = (view: View) => setState(s => ({ ...s, view }));

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setIsAiLoading(true);
    try {
      if (isSignUp) {
        await createUserWithEmailAndPassword(auth, authEmail, authPassword);
      } else {
        await signInWithEmailAndPassword(auth, authEmail, authPassword);
      }
      setShowAuthModal(false);
      setAuthEmail('');
      setAuthPassword('');
    } catch (err: any) {
      setAuthError(err.message || "Authentication failed");
    } finally {
      setIsAiLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
    } catch (err) {
      console.error("Logout failed:", err);
    }
  };

  const handleScan = async () => {
    if (!resumeInput.trim() || !user) return;
    setIsAiLoading(true);
    try {
      const result = await analyzeSkills(resumeInput);
      const newTasks = await generateDailyTasks(result.suggestedRole, result.currentSkills, result.missingSkills);
      
      const batch = writeBatch(db);
      
      // Update User Profile
      const userRef = doc(db, 'users', user.uid);
      batch.set(userRef, {
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        skillsData: result,
        updatedAt: serverTimestamp()
      }, { merge: true });

      // Clear old tasks and set new ones
      // Note: Typically you'd delete old tasks first, for now we just add new ones
      newTasks.forEach(task => {
        const taskRef = doc(db, 'users', user.uid, 'tasks', task.id);
        batch.set(taskRef, { ...task, uid: user.uid, createdAt: serverTimestamp() });
      });

      await batch.commit();
      setState(s => ({ ...s, view: 'dashboard' }));
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'scan_results');
    } finally {
      setIsAiLoading(false);
    }
  };

  const toggleTask = async (id: string) => {
    if (!user) return;
    const task = state.tasks.find(t => t.id === id);
    if (!task) return;

    try {
      const taskRef = doc(db, 'users', user.uid, 'tasks', id);
      const userRef = doc(db, 'users', user.uid);
      
      const isFinishing = !task.isCompleted;
      const pointChange = isFinishing ? 10 : -10;

      await updateDoc(taskRef, { isCompleted: isFinishing });
      await updateDoc(userRef, { totalPoints: state.totalPoints + pointChange });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `tasks/${id}`);
    }
  };

  const handleInterviewSubmit = async () => {
    if (!interviewAnswer.trim() || !state.skillsData || !user) return;
    setIsAiLoading(true);
    try {
      const feedback = await getMockInterviewFeedback(
        "Can you explain your experience with " + (state.skillsData.currentSkills[0] || "React") + "?",
        interviewAnswer,
        state.skillsData.suggestedRole
      );
      setInterviewFeedback(feedback);
      
      const userRef = doc(db, 'users', user.uid);
      await updateDoc(userRef, { totalPoints: state.totalPoints + 20 });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'interview_points');
    } finally {
      setIsAiLoading(false);
    }
  };

  // --- Sub-Components ---

  const Sidebar = () => (
    <div className="w-16 md:w-64 bg-slate-900 text-white h-screen flex flex-col p-4 fixed left-0 top-0 z-50">
      <div className="flex items-center gap-3 mb-12 px-2">
        <div className="bg-brand-500 p-2 rounded-xl">
          <Zap className="w-6 h-6 text-white" />
        </div>
        <span className="font-bold text-xl hidden md:block">ApexCareer</span>
      </div>

      <nav className="flex-1 space-y-2">
        {[
          { id: 'dashboard', icon: LayoutDashboard, label: 'Dashboard' },
          { id: 'scanner', icon: Search, label: 'Skill Scanner' },
          { id: 'tasks', icon: CheckCircle2, label: 'Daily Goals' },
          { id: 'interview', icon: Mic2, label: 'Mock Interview' },
          { id: 'portfolio', icon: Rocket, label: 'Portfolio' },
        ].map(item => (
          <button
            key={item.id}
            onClick={() => setView(item.id as View)}
            className={cn(
              "w-full flex items-center gap-3 p-3 rounded-xl transition-all",
              state.view === item.id 
                ? "bg-brand-500 text-white" 
                : "text-slate-400 hover:bg-slate-800 hover:text-white"
            )}
          >
            <item.icon className="w-5 h-5" />
            <span className="hidden md:block font-medium">{item.label}</span>
          </button>
        ))}
      </nav>

      <div className="pt-4 border-t border-slate-800 space-y-2">
        {user ? (
          <>
            <div className="flex items-center gap-3 p-2">
              <div className="w-10 h-10 rounded-full bg-slate-700 flex items-center justify-center overflow-hidden">
                {user.photoURL ? (
                  <img src={user.photoURL} alt="Profile" className="w-full h-full object-cover" />
                ) : (
                  <UserCircle className="w-6 h-6 text-slate-300" />
                )}
              </div>
              <div className="hidden md:block">
                <p className="text-sm font-semibold truncate">{user.displayName || 'Student'}</p>
                <p className="text-xs text-slate-500">Tier-2 Prodigy</p>
              </div>
            </div>
            <button 
              onClick={handleLogout}
              className="w-full flex items-center gap-3 p-3 rounded-xl text-slate-400 hover:bg-red-500/10 hover:text-red-500 transition-all"
            >
              <LogOut className="w-5 h-5" />
              <span className="hidden md:block font-medium">Logout</span>
            </button>
          </>
        ) : (
          <button 
            onClick={() => setShowAuthModal(true)}
            className="w-full flex items-center gap-3 p-3 rounded-xl bg-brand-500 text-white hover:bg-brand-600 transition-all"
          >
            <LogIn className="w-5 h-5" />
            <span className="hidden md:block font-medium">Login / Sign Up</span>
          </button>
        )}
      </div>
    </div>
  );

  const AuthModal = () => (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
      <motion.div 
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="bg-white rounded-3xl w-full max-w-md p-8 shadow-2xl relative"
      >
        <button 
          onClick={() => setShowAuthModal(false)}
          className="absolute top-4 right-4 text-slate-400 hover:text-slate-600"
        >
          <Plus className="w-6 h-6 rotate-45" />
        </button>

        <div className="text-center mb-8">
          <div className="w-16 h-16 bg-brand-50 rounded-2xl flex items-center justify-center mx-auto mb-4 border border-brand-100">
            <UserCircle className="w-8 h-8 text-brand-500" />
          </div>
          <h2 className="text-2xl font-bold">{isSignUp ? 'Create Account' : 'Welcome Back'}</h2>
          <p className="text-slate-500 mt-1">{isSignUp ? 'Start your career execution journey' : 'Resume your progress'}</p>
        </div>

        <form onSubmit={handleAuth} className="space-y-4">
          <div>
            <label className="block text-sm font-bold text-slate-700 mb-1">Email Address</label>
            <input 
              type="email" 
              required
              value={authEmail}
              onChange={(e) => setAuthEmail(e.target.value)}
              className="w-full px-4 py-3 rounded-xl border border-slate-200 focus:ring-2 focus:ring-brand-500 outline-none transition-all"
              placeholder="shreya@example.com"
            />
          </div>
          <div>
            <label className="block text-sm font-bold text-slate-700 mb-1">Password</label>
            <input 
              type="password" 
              required
              value={authPassword}
              onChange={(e) => setAuthPassword(e.target.value)}
              className="w-full px-4 py-3 rounded-xl border border-slate-200 focus:ring-2 focus:ring-brand-500 outline-none transition-all"
              placeholder="••••••••"
            />
          </div>

          {authError && (
            <div className="p-3 bg-red-50 text-red-600 text-sm rounded-lg border border-red-100 italic">
              {authError}
            </div>
          )}

          <button 
            type="submit"
            disabled={isAiLoading}
            className="w-full py-4 bg-slate-900 text-white rounded-xl font-bold hover:bg-black transition-all flex items-center justify-center gap-2"
          >
            {isAiLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : (isSignUp ? 'Sign Up' : 'Login')}
          </button>
        </form>

        <div className="mt-6 text-center">
          <button 
            onClick={() => setIsSignUp(!isSignUp)}
            className="text-brand-500 font-bold hover:underline"
          >
            {isSignUp ? 'Already have an account? Login' : "Don't have an account? Sign Up"}
          </button>
        </div>
      </motion.div>
    </div>
  );

  const Header = () => (
    <header className="h-20 bg-white/50 backdrop-blur-md border-b border-slate-200 sticky top-0 z-40 pl-16 md:pl-64 pr-6 flex items-center justify-between">
      <div className="flex items-center gap-6">
        <h1 className="text-xl font-bold capitalize">{state.view}</h1>
      </div>
      <div className="flex items-center gap-4">
        <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-orange-50 text-orange-600 border border-orange-100">
          <Flame className="w-4 h-4 fill-orange-600" />
          <span className="font-bold">{state.streak} Day Streak</span>
        </div>
        <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-blue-50 text-blue-600 border border-blue-100">
          <Trophy className="w-4 h-4" />
          <span className="font-bold">{state.totalPoints} pts</span>
        </div>
      </div>
    </header>
  );

  const DashboardView = () => (
    <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="md:col-span-2 glass-card p-6">
          <div className="flex items-center justify-between mb-6">
            <h3 className="text-lg font-bold">Execution Intensity</h3>
            <span className="text-sm text-slate-500">Last 7 Days</span>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={state.history}>
                <defs>
                  <linearGradient id="colorPoints" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#f97316" stopOpacity={0.3}/>
                    <stop offset="95%" stopColor="#f97316" stopOpacity={0}/>
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                <XAxis dataKey="day" axisLine={false} tickLine={false} tick={{fill: '#64748B', fontSize: 12}} dy={10} />
                <YAxis hide />
                <Tooltip 
                  contentStyle={{borderRadius: '12px', border: 'none', boxShadow: '0 4px 12px rgba(0,0,0,0.1)'}}
                />
                <Area type="monotone" dataKey="points" stroke="#f97316" strokeWidth={3} fillOpacity={1} fill="url(#colorPoints)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="glass-card p-6 flex flex-col justify-between bg-slate-900 border-none">
          <div>
            <div className="flex items-center justify-between mb-6">
              <h3 className="text-lg font-bold text-white">Target Goal</h3>
              <BrainCircuit className="w-5 h-5 text-brand-400" />
            </div>
            {state.skillsData ? (
              <div className="space-y-4">
                <div>
                  <p className="text-slate-400 text-xs uppercase tracking-wider mb-1">Recommended Role</p>
                  <p className="text-white text-xl font-bold">{state.skillsData.suggestedRole}</p>
                </div>
                <div>
                  <p className="text-slate-400 text-xs uppercase tracking-wider mb-1">Market Demand</p>
                  <div className="w-full bg-slate-800 rounded-full h-2">
                    <div 
                      className="bg-brand-500 h-2 rounded-full transition-all duration-1000" 
                      style={{ width: `${state.skillsData.marketDemand}%` }}
                    />
                  </div>
                  <p className="text-brand-400 text-right text-xs mt-1 font-bold">{state.skillsData.marketDemand}% Demand</p>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <p className="text-slate-400">Run Skill Scanner to set your target goal and action plan.</p>
                <button 
                  onClick={() => setView('scanner')}
                  className="w-full bg-brand-500 hover:bg-brand-600 text-white font-bold py-3 px-4 rounded-xl transition-colors flex items-center justify-center gap-2"
                >
                  <Search className="w-4 h-4" /> Start Scanner
                </button>
              </div>
            )}
          </div>
          <div className="mt-8 p-4 bg-slate-800/50 rounded-xl">
             <p className="text-xs text-brand-400 font-bold mb-1">PRO TIP</p>
             <p className="text-slate-300 text-sm italic">"Focus on building 1 high-quality project per month to show proof of work."</p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="glass-card p-6">
          <div className="flex items-center justify-between mb-6">
            <h3 className="text-lg font-bold">Today's Execution</h3>
            <button onClick={() => setView('tasks')} className="text-brand-500 text-sm font-bold flex items-center gap-1">
              View All <ArrowRight className="w-4 h-4" />
            </button>
          </div>
          <div className="space-y-4">
            {state.tasks.length > 0 ? (
              state.tasks.slice(0, 3).map(task => (
                <div 
                  key={task.id} 
                  onClick={() => toggleTask(task.id)}
                  className={cn(
                    "flex items-start gap-4 p-4 rounded-xl border transition-all cursor-pointer group",
                    task.isCompleted ? "bg-slate-50 border-slate-100" : "bg-white border-slate-200 hover:border-brand-300"
                  )}
                >
                  <div className={cn(
                    "w-6 h-6 rounded-md border-2 flex items-center justify-center shrink-0 mt-0.5 transition-colors",
                    task.isCompleted ? "bg-green-500 border-green-500" : "border-slate-300 group-hover:border-brand-500"
                  )}>
                    {task.isCompleted && <CheckCircle2 className="w-4 h-4 text-white" />}
                  </div>
                  <div className="flex-1">
                    <p className={cn("font-semibold", task.isCompleted && "text-slate-500 line-through")}>{task.title}</p>
                    <p className="text-sm text-slate-500 mt-0.5">{task.timeEstimate}</p>
                  </div>
                </div>
              ))
            ) : (
              <p className="text-slate-500 text-center py-8">No tasks generated yet.</p>
            )}
          </div>
        </div>

        <div className="glass-card p-6">
          <h3 className="text-lg font-bold mb-6">Skill Gap Overview</h3>
          {state.skillsData ? (
            <div className="space-y-6">
              <div>
                <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-3">Critical Missing Skills</p>
                <div className="flex flex-wrap gap-2">
                  {state.skillsData.missingSkills.map(skill => (
                    <span key={skill} className="px-3 py-1.5 rounded-lg bg-red-50 text-red-600 border border-red-100 text-sm font-medium">
                      {skill}
                    </span>
                  ))}
                </div>
              </div>
              <div>
                <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-3">Strong Foundations</p>
                <div className="flex flex-wrap gap-2">
                  {state.skillsData.currentSkills.map(skill => (
                    <span key={skill} className="px-3 py-1.5 rounded-lg bg-green-50 text-green-600 border border-green-100 text-sm font-medium">
                      {skill}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center h-48 text-slate-400 gap-3">
              <BrainCircuit className="w-12 h-12 opacity-20" />
              <p>Analyze your skills to see gaps</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  const ScannerView = () => (
    <div className="max-w-4xl mx-auto space-y-8 animate-in zoom-in duration-300">
      {!user && (
        <div className="bg-orange-50 border-2 border-orange-100 p-6 rounded-3xl text-center">
          <Flame className="w-8 h-8 text-orange-500 mx-auto mb-3" />
          <h3 className="text-lg font-bold text-orange-900">Login Required</h3>
          <p className="text-orange-700 mb-4">You need to be logged in to save your analysis and generate a roadmap.</p>
          <button 
            onClick={() => setShowAuthModal(true)}
            className="bg-orange-500 text-white px-6 py-2 rounded-xl font-bold hover:bg-orange-600"
          >
            Login / Sign Up
          </button>
        </div>
      )}
      <div className="text-center space-y-4">
        <h2 className="text-3xl font-black text-slate-900">Skill Gap Scanner</h2>
        <p className="text-slate-500 text-lg">Paste your resume content, project list, or just describe what you know. We'll find the gaps.</p>
      </div>

      <div className="glass-card p-8 space-y-6">
        <textarea
          value={resumeInput}
          onChange={(e) => setResumeInput(e.target.value)}
          placeholder="I know basic Python and HTML. I want to become a Web Developer at a startup. I built a simple calculator app..."
          className="w-full h-64 p-4 rounded-2xl border border-slate-200 focus:ring-2 focus:ring-brand-500 focus:border-brand-500 transition-all resize-none bg-slate-50/50"
          autoFocus
        />
        
        <div className="flex flex-col gap-4">
          <button
            onClick={handleScan}
            disabled={isAiLoading || !resumeInput.trim()}
            className="w-full h-16 bg-slate-900 hover:bg-black text-white rounded-2xl font-bold text-lg flex items-center justify-center gap-3 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isAiLoading ? (
              <Loader2 className="w-6 h-6 animate-spin" />
            ) : (
              <>Analyze My Career Gap <Zap className="w-5 h-5 fill-brand-400 text-brand-400" /></>
            )}
          </button>
          <p className="text-center text-sm text-slate-400">Available in English & Hinglish for Tier-2 accuracy.</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {[
          { icon: BrainCircuit, title: 'AI Logic', desc: 'Analyzes 1500+ job role requirements' },
          { icon: Zap, title: 'Fast Prep', desc: 'Instant task generation for execution' },
          { icon: Trophy, title: 'Indian Edge', desc: 'Salary-aligned for Tier-1,2 startups' },
        ].map((feat, i) => (
          <div key={i} className="flex gap-4 p-4">
            <div className="w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center shrink-0">
              <feat.icon className="w-6 h-6 text-slate-600" />
            </div>
            <div>
              <h4 className="font-bold text-slate-900">{feat.title}</h4>
              <p className="text-sm text-slate-500">{feat.desc}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );

  const TasksView = () => (
    <div className="max-w-2xl mx-auto space-y-8 pb-20">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold">Daily Tasks</h2>
          <p className="text-slate-500">Execute these to stay on track for {state.skillsData?.suggestedRole || 'Success'}</p>
        </div>
        <div className="text-right">
          <p className="text-sm font-bold text-slate-400 uppercase">Progress</p>
          <p className="text-2xl font-black text-brand-500">
            {state.tasks.filter(t => t.isCompleted).length}/{state.tasks.length}
          </p>
        </div>
      </div>

      <div className="space-y-4">
        {state.tasks.map((task, i) => (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.1 }}
            key={task.id}
            onClick={() => toggleTask(task.id)}
            className={cn(
              "group p-6 rounded-3xl border-2 transition-all cursor-pointer",
              task.isCompleted 
                ? "bg-green-50/50 border-green-100" 
                : "bg-white border-slate-100 hover:border-brand-500 shadow-sm hover:shadow-md"
            )}
          >
            <div className="flex items-start gap-5">
              <div className={cn(
                "w-10 h-10 rounded-2xl border-2 flex items-center justify-center shrink-0 transition-all",
                task.isCompleted 
                  ? "bg-green-500 border-green-500" 
                  : "border-slate-200 bg-slate-50 group-hover:bg-brand-50 group-hover:border-brand-500"
              )}>
                {task.isCompleted ? (
                   <CheckCircle2 className="w-6 h-6 text-white" />
                ) : (
                   <Zap className="w-5 h-5 text-slate-400 group-hover:text-brand-500 group-hover:fill-brand-500" />
                )}
              </div>
              <div className="flex-1">
                <div className="flex items-center gap-2 mb-1">
                  <span className={cn(
                    "px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-widest",
                    task.category === 'learning' ? "bg-blue-100 text-blue-700" :
                    task.category === 'coding' ? "bg-purple-100 text-purple-700" :
                    task.category === 'portfolio' ? "bg-orange-100 text-orange-700" :
                    "bg-slate-100 text-slate-700"
                  )}>
                    {task.category}
                  </span>
                  <span className="text-xs text-slate-400">• {task.timeEstimate}</span>
                </div>
                <h4 className={cn("text-lg font-bold", task.isCompleted && "text-slate-500 line-through")}>{task.title}</h4>
                <p className={cn("text-slate-500 mt-1", task.isCompleted && "opacity-50 line-through")}>{task.description}</p>
              </div>
            </div>
          </motion.div>
        ))}
      </div>

      <div className="p-8 rounded-3xl bg-brand-50 border-2 border-brand-100 flex items-center gap-6">
        <div className="w-16 h-16 rounded-2xl bg-brand-500 flex items-center justify-center shrink-0">
          <Trophy className="w-10 h-10 text-white" />
        </div>
        <div>
          <h4 className="text-lg font-bold text-slate-900">Consistent execution pays off!</h4>
          <p className="text-slate-600">Completing all tasks today earns you a <span className="font-bold">Execution Bonus</span> of +50 points.</p>
        </div>
      </div>
    </div>
  );

  const InterviewView = () => (
    <div className="max-w-4xl mx-auto space-y-8 animate-in slide-in-from-right-4 duration-500">
      <div className="glass-card p-8 flex gap-6 items-center">
        <div className="w-20 h-20 rounded-3xl bg-blue-100 flex items-center justify-center shrink-0">
          <Mic2 className="w-10 h-10 text-blue-600" />
        </div>
        <div>
          <h2 className="text-2xl font-bold">Mock Interview AI</h2>
          <p className="text-slate-500">Practice behavioral and technical questions for {state.skillsData?.suggestedRole || 'your target role'}.</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <div className="space-y-6">
          <div className="glass-card p-6 bg-slate-900 text-white">
            <div className="flex items-center gap-2 mb-4 text-brand-400 font-bold uppercase text-xs tracking-widest">
              <MessageSquare className="w-4 h-4" /> AI INTERVIEWER
            </div>
            <p className="text-xl font-medium leading-relaxed">
              "Can you explain your experience with {(state.skillsData?.currentSkills[0] || "coding")} and how you handle tight deadlines during project delivery?"
            </p>
          </div>

          <div className="space-y-4">
            <textarea
              value={interviewAnswer}
              onChange={(e) => setInterviewAnswer(e.target.value)}
              placeholder="Type your answer here... (be as detailed as possible)"
              className="w-full h-48 p-4 rounded-2xl border border-slate-200 focus:ring-2 focus:ring-brand-500 bg-white shadow-sm resize-none"
              autoFocus
            />
            <button
              onClick={handleInterviewSubmit}
              disabled={isAiLoading || !interviewAnswer.trim()}
              className="w-full bg-slate-900 text-white font-bold py-4 rounded-2xl hover:bg-black transition-all flex items-center justify-center gap-2"
            >
              {isAiLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : "Submit for Evaluation"}
            </button>
          </div>
        </div>

        <div className="space-y-6">
          <AnimatePresence mode="wait">
            {interviewFeedback ? (
              <motion.div 
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                className="glass-card p-6 space-y-6 overflow-hidden relative"
              >
                <div className="absolute top-0 right-0 p-4">
                  <div className="w-16 h-16 rounded-full border-4 border-brand-500 flex items-center justify-center">
                    <span className="text-xl font-black">{interviewFeedback.score}/10</span>
                  </div>
                </div>
                
                <div>
                  <h4 className="text-sm font-bold text-slate-400 uppercase tracking-widest mb-2">Detailed Feedback</h4>
                  <p className="text-slate-700 leading-relaxed whitespace-pre-wrap">{interviewFeedback.feedback}</p>
                </div>

                <div className="p-4 bg-brand-50 rounded-xl border border-brand-100">
                  <h4 className="text-xs font-bold text-brand-700 uppercase mb-2">Ideal Response Pattern</h4>
                  <p className="text-sm text-brand-900 italic line-clamp-4 hover:line-clamp-none cursor-help">
                    "{interviewFeedback.modelAnswer}"
                  </p>
                </div>
              </motion.div>
            ) : (
              <div className="glass-card p-12 flex flex-col items-center justify-center text-center text-slate-400 gap-4 border-dashed border-2">
                 <Mic2 className="w-16 h-16 opacity-10" />
                 <p className="max-w-[200px]">Your feedback and score will appear here after you submit an answer.</p>
              </div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );

  const PortfolioView = () => (
    <div className="max-w-4xl mx-auto space-y-8 animate-in fade-in duration-500">
       <div className="flex items-center justify-between">
          <h2 className="text-3xl font-black">Proof of Work</h2>
          <button className="bg-brand-500 text-white px-4 py-2 rounded-xl font-bold flex items-center gap-2 hover:bg-brand-600">
            <Plus className="w-5 h-5" /> Add Project
          </button>
       </div>

       <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
         {[
           { title: 'Personal Portfolio', status: 'Completed', stack: ['React', 'Tailwind'], img: 'https://picsum.photos/seed/web/400/250' },
           { title: 'Chat Application', status: 'In Progress', stack: ['Node.js', 'Socket.io'], img: 'https://picsum.photos/seed/code/400/250' },
         ].map((project, i) => (
           <div key={i} className="glass-card overflow-hidden group">
             <div className="h-48 bg-slate-200 overflow-hidden relative">
                <img src={project.img} alt={project.title} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" />
                <div className="absolute top-4 right-4 px-3 py-1 rounded-full bg-white/90 text-[10px] font-black uppercase text-slate-900 shadow-sm">
                  {project.status}
                </div>
             </div>
             <div className="p-6">
                <h4 className="text-xl font-bold mb-2">{project.title}</h4>
                <div className="flex flex-wrap gap-2 mb-4">
                  {project.stack.map(s => <span key={s} className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-xs font-semibold">{s}</span>)}
                </div>
                <button className="text-slate-900 font-bold text-sm flex items-center gap-2 hover:translate-x-1 transition-transform">
                  View Case Study <ArrowRight className="w-4 h-4" />
                </button>
             </div>
           </div>
         ))}
         
         <div className="border-2 border-dashed border-slate-200 rounded-3xl flex flex-col items-center justify-center p-12 text-center text-slate-400 group hover:border-brand-300 transition-colors cursor-pointer">
            <Plus className="w-12 h-12 mb-4 opacity-20 group-hover:opacity-100 group-hover:text-brand-500 transition-all" />
            <h4 className="font-bold text-slate-600">Next Recommended Project</h4>
            <p className="text-sm">Based on your gaps, build a <span className="text-brand-500 font-bold">Financial Tracker API</span></p>
         </div>
       </div>

       <div className="bg-slate-900 rounded-[2.5rem] p-10 text-white relative overflow-hidden">
          <div className="relative z-10 space-y-4 max-w-xl">
            <h3 className="text-3xl font-bold">The Portfolio Advantage</h3>
            <p className="text-slate-400 text-lg leading-relaxed">
              Tier-2 startups don't look for pedigrees. They look for GitHub repos and live deployments. 
              Our AI automatically scans your commits to generate weekly project reports.
            </p>
            <button className="bg-white text-slate-900 px-6 py-3 rounded-2xl font-black mt-4 hover:bg-brand-500 hover:text-white transition-all">
              Connect GitHub
            </button>
          </div>
          <Zap className="absolute -bottom-20 -right-20 w-80 h-80 text-white/5" />
       </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 font-sans">
      {Sidebar()}
      {Header()}
      
      <main className="pl-16 md:pl-64 p-6 md:p-10">
        <div className="max-w-7xl mx-auto">
          {state.view === 'dashboard' && DashboardView()}
          {state.view === 'scanner' && ScannerView()}
          {state.view === 'tasks' && TasksView()}
          {state.view === 'interview' && InterviewView()}
          {state.view === 'portfolio' && PortfolioView()}
        </div>
      </main>

      {showAuthModal && AuthModal()}

      {/* Persistence / Toast indicator for dev */}
      <div className="fixed bottom-4 right-4 bg-slate-900 text-white px-3 py-1.5 rounded-full text-[10px] font-mono border border-slate-700 shadow-2xl z-50 flex items-center gap-2">
        <div className={cn("w-1.5 h-1.5 rounded-full", user ? "bg-green-500" : "bg-red-500")} />
        {user ? "CLOUD SYNC" : "OFFLINE"}
      </div>
    </div>
  );
}

