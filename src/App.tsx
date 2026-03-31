/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useEffect, Component, ErrorInfo, ReactNode } from 'react';
import { Plus, Trash2, FileText, Clock, CheckCircle2, LayoutDashboard, ChevronRight, BarChart3, Coffee, Utensils, Users, LogIn, LogOut, User as UserIcon, AlertCircle, Download, Copy, Check, Timer, StopCircle, CheckCircle, RefreshCw } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  auth, 
  db, 
  signOut, 
  onAuthStateChanged, 
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  collection, 
  doc, 
  setDoc, 
  deleteDoc, 
  onSnapshot, 
  query, 
  orderBy, 
  getDoc,
  getDocs,
  serverTimestamp,
  Timestamp,
  User
} from './firebase';

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  }
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData.map(provider => ({
        providerId: provider.providerId,
        displayName: provider.displayName,
        email: provider.email,
        photoUrl: provider.photoURL
      })) || []
    },
    operationType,
    path
  }
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

class ErrorBoundary extends React.Component<{ children: ReactNode }, { hasError: boolean, error: Error | null }> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("Uncaught error:", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      let message = "Something went wrong.";
      try {
        const parsed = JSON.parse(this.state.error?.message || "");
        if (parsed.error) message = `Database Error: ${parsed.error}`;
      } catch {
        message = this.state.error?.message || message;
      }

      return (
        <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
          <div className="bg-white p-8 rounded-2xl shadow-xl max-w-md w-full border border-red-100 text-center">
            <div className="w-16 h-16 bg-red-50 text-red-600 rounded-full flex items-center justify-center mx-auto mb-6">
              <AlertCircle size={32} />
            </div>
            <h2 className="text-xl font-bold text-gray-900 mb-2">Application Error</h2>
            <p className="text-gray-600 mb-6">{message}</p>
            <button 
              onClick={() => window.location.reload()}
              className="w-full py-3 bg-blue-600 text-white rounded-xl font-semibold hover:bg-blue-700 transition-colors"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

interface TaskEntry {
  id: string;
  userId: string;
  taskName: string;
  identifier: string;
  actionTaken: string;
  startTime: string;
  endTime: string;
  files: number;
  createdAt?: Timestamp;
}

interface UserProfile {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  role?: 'admin' | 'agent';
  lastLogin?: Timestamp;
  createdAt?: Timestamp;
}

interface SummaryItem {
  taskName: string;
  totalFiles: number;
  totalMinutes: number;
  entryCount: number;
  isBreak?: boolean;
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}

function AppContent() {
  const [user, setUser] = useState<User | null>(null);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [entries, setEntries] = useState<TaskEntry[]>([]);
  const [taskName, setTaskName] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [actionTaken, setActionTaken] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [clientName, setClientName] = useState('');
  const [clients, setClients] = useState<string[]>([]);
  const [showReport, setShowReport] = useState(false);
  const [copied, setCopied] = useState(false);
  
  // Email Auth States
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isRegistering, setIsRegistering] = useState(false);
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  
  // Break Timer States
  const [activeBreak, setActiveBreak] = useState<{ type: string; startTime: Date } | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  
  // Admin States
  const [isAdmin, setIsAdmin] = useState(false);
  const [agents, setAgents] = useState<UserProfile[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [adminView, setAdminView] = useState(false);
  const [adminTab, setAdminTab] = useState<'production' | 'users'>('production');
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split('T')[0]);
  const [loadingAgents, setLoadingAgents] = useState(false);

  const isIframe = useMemo(() => {
    try {
      return window.self !== window.top;
    } catch (e) {
      return true;
    }
  }, []);

  // Auth listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      setIsAuthReady(true);
      if (u) {
        // Check if user is admin (default admin email)
        const defaultAdminEmail = "anthony.agluba@globalstrategic.com";
        const isDefaultAdmin = u.email === defaultAdminEmail && u.emailVerified;

        // Sync user profile
        const userRef = doc(db, 'users', u.uid);
        try {
          const userDoc = await getDoc(userRef);
          const userData = userDoc.data() as UserProfile | undefined;
          
          const profile: UserProfile = {
            uid: u.uid,
            email: u.email,
            displayName: u.displayName || u.email?.split('@')[0] || 'Agent',
            photoURL: u.photoURL,
            role: userData?.role || (isDefaultAdmin ? 'admin' : 'agent'),
            lastLogin: serverTimestamp() as Timestamp,
            createdAt: userData?.createdAt || serverTimestamp() as Timestamp
          };

          await setDoc(userRef, profile, { merge: true });
          setIsAdmin(profile.role === 'admin');
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `users/${u.uid}`);
        }
      } else {
        setIsAdmin(false);
        setAdminView(false);
      }
    });
    return () => unsubscribe();
  }, []);

  // Break Timer Effect
  useEffect(() => {
    let interval: any;
    if (activeBreak) {
      interval = setInterval(() => {
        const now = new Date();
        const diff = Math.floor((now.getTime() - activeBreak.startTime.getTime()) / 1000);
        setElapsedSeconds(diff);
      }, 1000);
    } else {
      setElapsedSeconds(0);
    }
    return () => clearInterval(interval);
  }, [activeBreak]);

  // Fetch agents if admin
  useEffect(() => {
    if (isAdmin && (adminView || adminTab === 'users')) {
      setLoadingAgents(true);
      const q = query(collection(db, 'users'));
      const unsubscribe = onSnapshot(q, (snapshot) => {
        const users = snapshot.docs.map(doc => doc.data() as UserProfile);
        setAgents(users.filter(a => a.uid !== user?.uid));
        setLoadingAgents(false);
      }, (error) => {
        handleFirestoreError(error, OperationType.LIST, 'users');
        setLoadingAgents(false);
      });
      return () => unsubscribe();
    }
  }, [isAdmin, adminView, adminTab, user]);

  const toggleUserRole = async (targetUser: UserProfile) => {
    if (!isAdmin) return;
    const newRole = targetUser.role === 'admin' ? 'agent' : 'admin';
    const userRef = doc(db, 'users', targetUser.uid);
    try {
      await setDoc(userRef, { role: newRole }, { merge: true });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${targetUser.uid}`);
    }
  };

  const resetUserAccount = async (targetUser: UserProfile) => {
    if (!isAdmin) return;
    if (!window.confirm(`Are you sure you want to reset ${targetUser.email}'s account? This will delete all their entries and profile data. This cannot be undone.`)) return;
    
    try {
      // Delete entries
      const entriesRef = collection(db, 'users', targetUser.uid, 'entries');
      const entriesSnap = await getDocs(entriesRef);
      const deletePromises = entriesSnap.docs.map(d => deleteDoc(d.ref));
      await Promise.all(deletePromises);
      
      // Delete profile
      await deleteDoc(doc(db, 'users', targetUser.uid));
      
      // Note: We cannot delete the Auth account from the client SDK, 
      // but deleting the Firestore data effectively "resets" their app state.
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `users/${targetUser.uid}`);
    }
  };

  // Firestore listener
  useEffect(() => {
    if (!user || !isAuthReady) {
      setEntries([]);
      return;
    }

    // Determine whose entries to fetch
    const targetUserId = (adminView && selectedAgentId) ? selectedAgentId : user.uid;
    const path = `users/${targetUserId}/entries`;
    const q = query(collection(db, path), orderBy('createdAt', 'desc'));
    
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const data = snapshot.docs.map(doc => ({
        ...doc.data(),
        id: doc.id
      })) as TaskEntry[];
      setEntries(data);
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    });

    return () => unsubscribe();
  }, [user, isAuthReady, adminView, selectedAgentId]);

  // Clients listener
  useEffect(() => {
    if (!user || !isAuthReady) {
      setClients([]);
      return;
    }

    const path = 'clients';
    const q = query(collection(db, path), orderBy('name', 'asc'));
    
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const data = snapshot.docs.map(doc => doc.data().name as string);
      setClients(data);
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    });

    return () => unsubscribe();
  }, [user, isAuthReady]);

  const getCurrentTime = () => {
    return new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  };

  // Auto-fill start time on mount
  useEffect(() => {
    const now = getCurrentTime();
    if (!startTime) setStartTime(now);
  }, []);

  const calculateMinutes = (start: string, end: string) => {
    if (!start || !end) return 0;
    const [startH, startM] = start.split(':').map(Number);
    const [endH, endM] = end.split(':').map(Number);
    
    let diff = (endH * 60 + endM) - (startH * 60 + startM);
    if (diff < 0) diff += 24 * 60; // Handle overnight tasks if needed, though usually EOD is same day
    return diff;
  };

  const formatTime = (seconds: number) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return [h, m, s].map(v => v.toString().padStart(2, '0')).join(':');
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) return;
    
    setAuthError(null);
    setResetSent(false);
    setIsAuthenticating(true);
    
    try {
      if (isRegistering) {
        await createUserWithEmailAndPassword(auth, email, password);
      } else {
        await signInWithEmailAndPassword(auth, email, password);
      }
      setEmail('');
      setPassword('');
    } catch (error: any) {
      console.error("Auth failed:", error);
      let message = error.message;
      if (error.code === 'auth/user-not-found' || error.code === 'auth/invalid-credential') message = "Invalid email or password. If you haven't created an account yet, please click 'Sign Up' below.";
      if (error.code === 'auth/wrong-password') message = "Incorrect password.";
      if (error.code === 'auth/email-already-in-use') message = "An account already exists with this email.";
      if (error.code === 'auth/weak-password') message = "Password should be at least 6 characters.";
      setAuthError(message);
    } finally {
      setIsAuthenticating(false);
    }
  };

  const handleResetPassword = async () => {
    if (!email) {
      setAuthError("Please enter your email address first.");
      return;
    }
    setAuthError(null);
    try {
      await sendPasswordResetEmail(auth, email);
      setResetSent(true);
    } catch (error: any) {
      console.error("Reset failed:", error);
      setAuthError(error.message);
    }
  };

  const logout = async () => {
    try {
      await signOut(auth);
    } catch (error) {
      console.error("Logout failed:", error);
    }
  };

  const deleteMyAccount = async () => {
    if (!user) return;
    if (!window.confirm("Are you sure you want to delete your account data? This will delete all your production logs and profile information. This cannot be undone.")) return;
    
    try {
      // Delete entries
      const entriesRef = collection(db, 'users', user.uid, 'entries');
      const entriesSnap = await getDocs(entriesRef);
      const deletePromises = entriesSnap.docs.map(d => deleteDoc(d.ref));
      await Promise.all(deletePromises);
      
      // Delete profile
      await deleteDoc(doc(db, 'users', user.uid));
      
      alert("Your account data has been deleted. You will now be logged out.");
      await logout();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `users/${user.uid}`);
    }
  };

  const addEntry = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!taskName || !startTime || !user) return;

    const now = getCurrentTime();
    const finalEndTime = endTime || now;
    const entryId = crypto.randomUUID();
    const path = `users/${user.uid}/entries`;

    const newEntry = {
      id: entryId,
      userId: user.uid,
      taskName,
      identifier,
      actionTaken,
      startTime,
      endTime: finalEndTime,
      files: 1,
      createdAt: serverTimestamp()
    };

    try {
      await setDoc(doc(db, path, entryId), newEntry);
      setTaskName('');
      setIdentifier('');
      setActionTaken('');
      setStartTime(now);
      setEndTime('');
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `${path}/${entryId}`);
    }
  };

  const startBreak = (type: string) => {
    setActiveBreak({ type, startTime: new Date() });
  };

  const stopBreak = async () => {
    if (!activeBreak || !user) return;
    
    const now = new Date();
    const endTimeStr = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    const startTimeStr = activeBreak.startTime.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    
    const entryId = crypto.randomUUID();
    const path = `users/${user.uid}/entries`;

    const breakEntry = {
      id: entryId,
      userId: user.uid,
      taskName: 'Break',
      identifier: activeBreak.type,
      actionTaken: `Took a ${activeBreak.type.toLowerCase()}`,
      startTime: startTimeStr,
      endTime: endTimeStr,
      files: 0,
      createdAt: serverTimestamp()
    };

    try {
      await setDoc(doc(db, path, entryId), breakEntry);
      setActiveBreak(null);
      setStartTime(endTimeStr);
      setEndTime('');
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `${path}/${entryId}`);
    }
  };

  const removeEntry = async (id: string) => {
    if (!user) return;
    const path = `users/${user.uid}/entries/${id}`;
    try {
      await deleteDoc(doc(db, path));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  };

  const exportToCSV = () => {
    if (filteredEntries.length === 0) return;

    const productiveEntries = filteredEntries.filter(e => e.taskName !== 'Break');
    if (productiveEntries.length === 0) return;

    const headers = ['Task Category', 'Identifier/Ref #', 'Action Taken', 'Start Time', 'End Time', 'Duration (mins)', 'Files'];
    const rows = productiveEntries.map(entry => [
      entry.taskName,
      entry.identifier || 'N/A',
      `"${entry.actionTaken.replace(/"/g, '""')}"`, // Escape quotes
      entry.startTime,
      entry.endTime,
      calculateMinutes(entry.startTime, entry.endTime),
      entry.files
    ]);

    const csvContent = [
      headers.join(','),
      ...rows.map(row => row.join(','))
    ].join('\n');

    const [year, month, day] = selectedDate.split('-').map(Number);
    const dateObj = new Date(year, month - 1, day);
    const mmm = dateObj.toLocaleString('default', { month: 'short' });
    const dd = String(day).padStart(2, '0');
    const yyyy = year;
    const formattedDate = `${mmm}-${dd}-${yyyy}`;
    const fileName = `${clientName || 'Client'} Report - ${formattedDate}.csv`;

    // Save client name if it's new
    if (clientName && !clients.includes(clientName)) {
      const clientRef = doc(db, 'clients', clientName.replace(/\//g, '_')); // Sanitize ID
      setDoc(clientRef, {
        name: clientName,
        createdAt: serverTimestamp()
      }).catch(err => console.error('Failed to save client name:', err));
    }

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', fileName);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handlePrint = () => {
    if (isIframe) {
      window.open(window.location.href, '_blank');
    } else {
      window.print();
    }
  };

  const copySummaryToClipboard = async () => {
    if (productiveSummary.length === 0) return;

    const fteCount = (totalMinutesAll / 420).toFixed(2);
    const tableHtml = `
      <table border="1" cellpadding="8" cellspacing="0" style="border-collapse: collapse; font-family: 'Segoe UI', Calibri, Arial, sans-serif; font-size: 10pt; color: #333333; width: 100%; max-width: 600px;">
        <thead>
          <tr style="background-color: #f8fafc; color: #1e293b;">
            <th style="border: 1px solid #e2e8f0; text-align: center; font-weight: 600;">Task Category</th>
            <th style="border: 1px solid #e2e8f0; text-align: center; font-weight: 600;">Files</th>
            <th style="border: 1px solid #e2e8f0; text-align: center; font-weight: 600;">Duration (mins)</th>
          </tr>
        </thead>
        <tbody>
          ${productiveSummary.map(item => `
            <tr>
              <td style="border: 1px solid #e2e8f0; text-align: center;">${item.taskName}</td>
              <td style="border: 1px solid #e2e8f0; text-align: center;">${item.totalFiles}</td>
              <td style="border: 1px solid #e2e8f0; text-align: center;">${item.totalMinutes}</td>
            </tr>
          `).join('')}
          <tr style="font-weight: bold; background-color: #f1f5f9;">
            <td style="border: 1px solid #e2e8f0; text-align: center;">Total</td>
            <td style="border: 1px solid #e2e8f0; text-align: center;">${totalFilesAll}</td>
            <td style="border: 1px solid #e2e8f0; text-align: center;">${totalMinutesAll}</td>
          </tr>
          <tr style="font-weight: bold; color: #2563eb; background-color: #eff6ff;">
            <td colspan="2" style="border: 1px solid #e2e8f0; text-align: right; padding-right: 15px;">FTE COUNT</td>
            <td style="border: 1px solid #e2e8f0; text-align: center;">${fteCount}</td>
          </tr>
        </tbody>
      </table>
    `;

    const tableText = productiveSummary.map(item => `${item.taskName}: ${item.totalFiles} files, ${item.totalMinutes} mins`).join('\n') + 
                     `\nTotal: ${totalFilesAll} files, ${totalMinutesAll} mins` +
                     `\nFTE COUNT: ${fteCount}`;

    try {
      const blobHtml = new Blob([tableHtml], { type: 'text/html' });
      const blobText = new Blob([tableText], { type: 'text/plain' });
      const data = [new ClipboardItem({ 'text/html': blobHtml, 'text/plain': blobText })];
      await navigator.clipboard.write(data);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy: ', err);
      try {
        await navigator.clipboard.writeText(tableText);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      } catch (e) {
        console.error('Fallback copy failed: ', e);
      }
    }
  };

  const filteredEntries = useMemo(() => {
    if (!selectedDate) return entries;
    return entries.filter(e => {
      if (!e.createdAt) return true;
      const date = e.createdAt.toDate().toISOString().split('T')[0];
      return date === selectedDate;
    });
  }, [entries, selectedDate]);

  const summary = useMemo(() => {
    const map = new Map<string, SummaryItem>();
    
    filteredEntries.forEach(entry => {
      const mins = calculateMinutes(entry.startTime, entry.endTime);
      const category = entry.taskName === 'Break' ? entry.identifier : entry.taskName;
      const isBreak = entry.taskName === 'Break';
      
      const existing = map.get(category) || {
        taskName: category,
        totalFiles: 0,
        totalMinutes: 0,
        entryCount: 0,
        isBreak
      };
      
      map.set(category, {
        ...existing,
        totalFiles: existing.totalFiles + entry.files,
        totalMinutes: existing.totalMinutes + mins,
        entryCount: existing.entryCount + 1
      });
    });
    
    return Array.from(map.values());
  }, [filteredEntries]);

  const productiveSummary = useMemo(() => summary.filter(s => !s.isBreak), [summary]);
  const breakSummary = useMemo(() => summary.filter(s => s.isBreak), [summary]);

  const totalMinutesAll = productiveSummary.reduce((acc, curr) => acc + curr.totalMinutes, 0);
  const totalFilesAll = productiveSummary.reduce((acc, curr) => acc + curr.totalFiles, 0);
  const totalBreakMinutes = breakSummary.reduce((acc, curr) => acc + curr.totalMinutes, 0);

  const uniqueTaskNames = useMemo(() => {
    const names = new Set<string>();
    filteredEntries.forEach(e => {
      if (e.taskName && e.taskName !== 'Break') names.add(e.taskName);
    });
    return Array.from(names).sort();
  }, [filteredEntries]);

  const uniqueActions = useMemo(() => {
    const actions = new Set<string>();
    filteredEntries.forEach(e => {
      if (e.actionTaken && e.taskName !== 'Break') actions.add(e.actionTaken);
    });
    return Array.from(actions).sort();
  }, [filteredEntries]);

  const filteredActions = useMemo(() => {
    if (!actionTaken) return uniqueActions.slice(0, 3);
    return uniqueActions
      .filter(a => a.toLowerCase().includes(actionTaken.toLowerCase()) && a !== actionTaken)
      .slice(0, 3);
  }, [uniqueActions, actionTaken]);

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-[#1A1A1A] font-sans selection:bg-blue-100">
      {/* Header */}
      <header className="bg-white border-b border-gray-200 px-6 py-4 sticky top-0 z-10 shadow-sm">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <img 
              src="https://www.globalstrategic.com/wp-content/uploads/2021/03/GlobalStrategic-Logo-Final-01.png" 
              alt="Global Strategic Logo" 
              className="h-10 w-auto"
              referrerPolicy="no-referrer"
            />
            <div className="h-6 w-px bg-gray-200 mx-1 hidden sm:block"></div>
            <h1 className="text-xl font-semibold tracking-tight text-gray-800">End-of-Day Report Generator</h1>
          </div>
          <div className="flex items-center gap-4">
            <div className="text-sm text-gray-500 font-medium hidden sm:block">
              {new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
            </div>
            {user ? (
              <div className="flex items-center gap-3 pl-4 border-l border-gray-100">
                <div className="text-right hidden sm:block">
                  <p className="text-xs font-bold text-gray-900 leading-none">{user.displayName}</p>
                  <p className="text-[10px] text-gray-400 mt-0.5">{user.email}</p>
                </div>
                <button 
                  onClick={logout}
                  className="p-2 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-all"
                  title="Logout"
                >
                  <LogOut size={18} />
                </button>
                <button 
                  onClick={deleteMyAccount}
                  className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-all"
                  title="Delete My Account Data"
                >
                  <Trash2 size={18} />
                </button>
              </div>
            ) : (
              <div className="text-sm text-gray-400 font-medium italic">
                Guest Mode
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto p-6">
        {user && (
          <div className="mb-8 flex flex-col sm:flex-row items-center justify-between gap-4 p-4 bg-white rounded-2xl border border-gray-100 shadow-sm">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-blue-50 text-blue-600 rounded-lg">
                <Users size={18} />
              </div>
              <div>
                <h2 className="text-sm font-bold text-gray-900 leading-none">Client Selection</h2>
                <p className="text-[10px] text-gray-400 mt-1">Set the client name for your reports</p>
              </div>
            </div>
            <div className="w-full sm:w-72 relative">
              <input
                type="text"
                list="client-list"
                value={clientName}
                onChange={e => setClientName(e.target.value)}
                placeholder="Select or enter client name..."
                className="w-full px-4 py-2.5 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all outline-none text-xs font-semibold shadow-inner"
              />
              <datalist id="client-list">
                {clients.map(client => (
                  <option key={client} value={client} />
                ))}
              </datalist>
            </div>
          </div>
        )}

        {isAdmin && (
          <div className="mb-8 space-y-4">
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 p-4 bg-white rounded-2xl border border-blue-100 shadow-sm">
              <div className="flex items-center gap-3">
                <div className={`p-2 rounded-lg bg-blue-600 text-white`}>
                  <LayoutDashboard size={20} />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-gray-900 leading-none">Admin Dashboard</h2>
                  <p className="text-[10px] text-gray-400 mt-1">Manage and view agent production</p>
                </div>
              </div>
              <div className="flex items-center gap-2 bg-gray-50 p-1 rounded-xl border border-gray-100">
                <button
                  onClick={() => setAdminTab('production')}
                  className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${adminTab === 'production' ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-400 hover:text-gray-600'}`}
                >
                  Production
                </button>
                <button
                  onClick={() => {
                    setAdminTab('users');
                    setAdminView(false);
                    setSelectedAgentId(null);
                  }}
                  className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${adminTab === 'users' ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-400 hover:text-gray-600'}`}
                >
                  Users
                </button>
              </div>
            </div>

            {adminTab === 'production' && (
              <div className="flex flex-wrap items-center gap-3 p-4 bg-white rounded-2xl border border-blue-100 shadow-sm">
                <div className="flex items-center gap-2 bg-gray-50 p-1 rounded-xl border border-gray-100">
                  <button
                    onClick={() => {
                      setAdminView(false);
                      setSelectedAgentId(null);
                    }}
                    className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${!adminView ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-400 hover:text-gray-600'}`}
                  >
                    My View
                  </button>
                  <button
                    onClick={() => setAdminView(true)}
                    className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${adminView ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-400 hover:text-gray-600'}`}
                  >
                    Agent View
                  </button>
                </div>
                
                {adminView && (
                  <>
                    <select
                      value={selectedAgentId || ''}
                      onChange={(e) => setSelectedAgentId(e.target.value || null)}
                      className="flex-1 sm:flex-none px-3 py-2 bg-white border border-gray-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">Select Agent</option>
                      {agents.map(agent => (
                        <option key={agent.uid} value={agent.uid}>{agent.displayName || agent.email}</option>
                      ))}
                    </select>
                    <input
                      type="date"
                      value={selectedDate}
                      onChange={(e) => setSelectedDate(e.target.value)}
                      className="flex-1 sm:flex-none px-3 py-2 bg-white border border-gray-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </>
                )}
                
                {!adminView && (
                  <input
                    type="date"
                    value={selectedDate}
                    onChange={(e) => setSelectedDate(e.target.value)}
                    className="flex-1 sm:flex-none px-3 py-2 bg-white border border-gray-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-blue-500"
                  />
                )}
              </div>
            )}

            {adminTab === 'users' && (
              <div className="bg-white rounded-2xl border border-blue-100 shadow-sm overflow-hidden">
                <div className="p-4 border-b border-gray-100 bg-gray-50/50">
                  <h3 className="text-sm font-bold text-gray-900">User Management</h3>
                  <p className="text-[10px] text-gray-400">Manage user roles and permissions</p>
                </div>
                <div className="divide-y divide-gray-100">
                  {loadingAgents ? (
                    <div className="p-8 text-center text-gray-400 text-sm">Loading users...</div>
                  ) : agents.length === 0 ? (
                    <div className="p-8 text-center text-gray-400 text-sm">No other users found.</div>
                  ) : (
                    agents.map(agent => (
                      <div key={agent.uid} className="p-4 flex items-center justify-between hover:bg-gray-50 transition-colors">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-full bg-blue-50 flex items-center justify-center text-blue-600 font-bold overflow-hidden">
                            {agent.photoURL ? (
                              <img src={agent.photoURL} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                            ) : (
                              (agent.displayName || agent.email || '?').charAt(0).toUpperCase()
                            )}
                          </div>
                          <div>
                            <p className="text-sm font-bold text-gray-900">{agent.displayName || 'Unnamed User'}</p>
                            <p className="text-xs text-gray-400">{agent.email}</p>
                            {agent.lastLogin && (
                              <p className="text-[10px] text-gray-400 mt-0.5">
                                Last active: {agent.lastLogin.toDate().toLocaleString()}
                              </p>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className={`px-2 py-1 rounded-md text-[10px] font-bold uppercase tracking-wider ${agent.role === 'admin' ? 'bg-purple-50 text-purple-600 border border-purple-100' : 'bg-blue-50 text-blue-600 border border-blue-100'}`}>
                            {agent.role || 'agent'}
                          </span>
                          <button
                            onClick={() => toggleUserRole(agent)}
                            className="p-2 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-all"
                            title={agent.role === 'admin' ? 'Demote to Agent' : 'Promote to Admin'}
                          >
                            <Users size={18} />
                          </button>
                          <button
                            onClick={() => resetUserAccount(agent)}
                            className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-all"
                            title="Reset Account (Delete Data)"
                          >
                            <Trash2 size={18} />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {adminTab === 'production' && (
          <>
            {!isAdmin && user && (
              <div className="mb-8 flex items-center justify-between p-4 bg-white rounded-2xl border border-gray-100 shadow-sm">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-gray-50 text-gray-400 rounded-lg">
                    <Clock size={20} />
                  </div>
                  <div>
                    <h2 className="text-sm font-bold text-gray-900 leading-none">Daily Production</h2>
                    <p className="text-[10px] text-gray-400 mt-1">Track your work for the day</p>
                  </div>
                </div>
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="px-3 py-2 bg-white border border-gray-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            )}

            {!user ? (
          <div className="py-20 text-center">
            <div className="mb-8">
              <img 
                src="https://www.globalstrategic.com/wp-content/uploads/2021/03/GlobalStrategic-Logo-Final-01.png" 
                alt="Global Strategic Logo" 
                className="h-16 w-auto mx-auto"
                referrerPolicy="no-referrer"
              />
            </div>
            <h2 className="text-2xl font-bold text-gray-900 mb-2">Welcome to End-of-Day Report Generator</h2>
            <p className="text-gray-500 mb-8 max-w-sm mx-auto">Please login with your work account to start tracking your daily tasks and generate reports.</p>
            
            {authError && (
              <div className="mb-8 p-4 bg-red-50 border border-red-100 rounded-xl text-left max-w-md mx-auto">
                <p className="text-xs font-bold text-red-600 uppercase tracking-wider mb-1 flex items-center gap-2">
                  <AlertCircle size={14} />
                  {isRegistering ? 'Registration Error' : 'Login Error'}
                </p>
                <p className="text-sm text-red-700 break-words font-mono">{authError}</p>
              </div>
            )}

            {resetSent && (
              <div className="mb-8 p-4 bg-green-50 border border-green-100 rounded-xl text-left max-w-md mx-auto">
                <p className="text-xs font-bold text-green-600 uppercase tracking-wider mb-1 flex items-center gap-2">
                  <CheckCircle size={14} />
                  Reset Email Sent
                </p>
                <p className="text-sm text-green-700">Check your inbox for instructions to reset your password.</p>
              </div>
            )}

            <form onSubmit={handleEmailAuth} className="max-w-md mx-auto space-y-4 mb-8">
              <div>
                <label className="block text-left text-xs font-bold text-gray-400 uppercase tracking-wider mb-1.5 ml-1">Email Address</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="agent@globalstrategic.com"
                  className="w-full px-4 py-3 bg-white border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all outline-none"
                />
              </div>
              <div>
                <label className="block text-left text-xs font-bold text-gray-400 uppercase tracking-wider mb-1.5 ml-1">Password</label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-4 py-3 bg-white border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all outline-none"
                />
                {!isRegistering && (
                  <button
                    type="button"
                    onClick={handleResetPassword}
                    className="mt-2 text-xs font-bold text-blue-600 hover:text-blue-700 transition-colors ml-1"
                  >
                    Forgot Password?
                  </button>
                )}
              </div>
              <button 
                type="submit"
                disabled={isAuthenticating}
                className="w-full py-4 bg-blue-600 text-white rounded-2xl font-bold hover:bg-blue-700 transition-all shadow-xl shadow-blue-100 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isAuthenticating ? 'Processing...' : (isRegistering ? 'Create Account' : 'Login to Dashboard')}
              </button>
              
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsRegistering(!isRegistering);
                    setAuthError(null);
                  }}
                  className="text-sm text-blue-600 font-semibold hover:underline"
                >
                  {isRegistering ? 'Already have an account? Login' : "Don't have an account? Sign Up"}
                </button>
              </div>
            </form>

            <div className="p-4 bg-amber-50 rounded-xl border border-amber-100 max-w-md mx-auto">
              <p className="text-sm text-amber-800 font-medium mb-2 flex items-center justify-center gap-2">
                <AlertCircle size={16} />
                Login issues?
              </p>
              <p className="text-xs text-amber-700 mb-4">
                If you see a "missing initial state" error, it's because the login is being blocked by the browser's iframe security.
              </p>
              <button 
                onClick={() => window.open(window.location.href, '_blank')}
                className="text-xs font-bold text-amber-900 underline hover:text-amber-950"
              >
                Open App in New Tab to Login
              </button>
              
              <div className="mt-6 pt-6 border-t border-amber-100">
                <p className="text-[10px] font-bold text-amber-600 uppercase tracking-widest mb-3">Still stuck?</p>
                <button
                  onClick={() => {
                    localStorage.clear();
                    sessionStorage.clear();
                    window.location.reload();
                  }}
                  className="text-xs font-bold text-amber-900 hover:text-amber-950 transition-colors flex items-center justify-center gap-2 mx-auto"
                >
                  <RefreshCw size={14} />
                  Reset App Cache & Reload
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            {/* Left Column: Form and List */}
            <div className="lg:col-span-7 space-y-8">
              {/* Entry Form */}
              {!adminView && (
                <section id="task-entry-form" className="bg-white rounded-2xl border-2 border-blue-50 p-6 shadow-md shadow-blue-50/50 transition-all hover:shadow-lg hover:shadow-blue-100/50">
                  <div className="flex items-center justify-between mb-6">
                    <div className="flex items-center gap-2">
                      <Plus size={18} className="text-blue-600" />
                      <h2 className="font-semibold text-gray-800">Add Task Entry</h2>
                    </div>
                  </div>
                  <form onSubmit={addEntry} className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-bold text-gray-400 uppercase tracking-wider mb-1.5">Task Category</label>
                        <input
                          type="text"
                          required
                          value={taskName}
                          onChange={e => setTaskName(e.target.value)}
                          placeholder="e.g., Data Entry, Audit"
                          list="task-suggestions"
                          className="w-full px-4 py-2.5 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all outline-none"
                        />
                        <datalist id="task-suggestions">
                          {uniqueTaskNames.map(name => (
                            <option key={name} value={name} />
                          ))}
                        </datalist>
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-gray-400 uppercase tracking-wider mb-1.5">Identifier / Ref #</label>
                        <input
                          type="text"
                          value={identifier}
                          onChange={e => setIdentifier(e.target.value)}
                          placeholder="e.g., TKT-102, PROJ-X"
                          className="w-full px-4 py-2.5 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all outline-none"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-400 uppercase tracking-wider mb-1.5">Action Taken</label>
                      <textarea
                        required
                        value={actionTaken}
                        onChange={e => setActionTaken(e.target.value)}
                        placeholder="Describe the specific work performed..."
                        rows={2}
                        className="w-full px-4 py-2.5 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all outline-none resize-none"
                      />
                      {filteredActions.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-2">
                          <span className="text-[10px] font-bold text-gray-300 uppercase tracking-widest self-center mr-1">Suggestions:</span>
                          {filteredActions.map((action, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => setActionTaken(action)}
                              className="text-[10px] bg-blue-50 text-blue-600 px-2 py-1 rounded-lg border border-blue-100 hover:bg-blue-100 transition-colors truncate max-w-[150px]"
                              title={action}
                            >
                              {action}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-bold text-gray-400 uppercase tracking-wider mb-1.5">Start Time</label>
                        <input
                          type="time"
                          readOnly
                          value={startTime}
                          className="w-full px-4 py-2.5 bg-gray-100 border border-gray-200 rounded-xl cursor-not-allowed outline-none font-medium text-gray-500"
                          title="Start time is automatically captured"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-gray-400 uppercase tracking-wider mb-1.5">End Time (Auto-filled on Add)</label>
                        <input
                          type="time"
                          value={endTime}
                          onChange={e => setEndTime(e.target.value)}
                          placeholder="Auto"
                          className="w-full px-4 py-2.5 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all outline-none italic text-gray-400"
                        />
                      </div>
                    </div>
                    <button
                      type="submit"
                      className="w-full mt-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold py-3 rounded-xl transition-colors flex items-center justify-center gap-2 shadow-lg shadow-blue-100"
                    >
                      <Plus size={18} />
                      Add to Daily Log
                    </button>

                    <div className="pt-4 border-t border-gray-100">
                      <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-3 text-center">Quick Log</p>
                      
                      <div className="grid grid-cols-3 sm:grid-cols-5 gap-3">
                        <button
                          type="button"
                          onClick={() => startBreak('Quick Break')}
                          className="flex flex-col items-center justify-center gap-1.5 p-3 rounded-xl border border-amber-100 bg-amber-50 text-amber-700 hover:bg-amber-100 transition-all group"
                        >
                          <Coffee size={18} className="group-hover:scale-110 transition-transform" />
                          <span className="text-[10px] font-bold uppercase tracking-tight">Break</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => startBreak('Lunch Break')}
                          className="flex flex-col items-center justify-center gap-1.5 p-3 rounded-xl border border-emerald-100 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 transition-all group"
                        >
                          <Utensils size={18} className="group-hover:scale-110 transition-transform" />
                          <span className="text-[10px] font-bold uppercase tracking-tight">Lunch</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => startBreak('Huddle')}
                          className="flex flex-col items-center justify-center gap-1.5 p-3 rounded-xl border border-purple-100 bg-purple-50 text-purple-700 hover:bg-purple-100 transition-all group"
                        >
                          <Users size={18} className="group-hover:scale-110 transition-transform" />
                          <span className="text-[10px] font-bold uppercase tracking-tight">Huddle</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => startBreak('Restroom')}
                          className="flex flex-col items-center justify-center gap-1.5 p-3 rounded-xl border border-blue-100 bg-blue-50 text-blue-700 hover:bg-blue-100 transition-all group"
                        >
                          <span className="text-lg group-hover:scale-110 transition-transform">🚽</span>
                          <span className="text-[10px] font-bold uppercase tracking-tight">Restroom</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => startBreak('Water')}
                          className="flex flex-col items-center justify-center gap-1.5 p-3 rounded-xl border border-cyan-100 bg-cyan-50 text-cyan-700 hover:bg-cyan-100 transition-all group"
                        >
                          <span className="text-lg group-hover:scale-110 transition-transform">💧</span>
                          <span className="text-[10px] font-bold uppercase tracking-tight">Water</span>
                        </button>
                      </div>
                    </div>
                  </form>
                </section>
              )}

              {/* Daily Log List */}
              <section className="space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Clock size={18} className="text-gray-400" />
                    <h2 className="font-semibold text-gray-800">Daily Log</h2>
                  </div>
                  <span className="text-xs font-bold text-gray-400 bg-gray-100 px-2 py-1 rounded-md">
                    {filteredEntries.length} {filteredEntries.length === 1 ? 'Entry' : 'Entries'}
                  </span>
                </div>
                
                <div className="space-y-3">
                  <AnimatePresence initial={false}>
                    {adminView && !selectedAgentId ? (
                      <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        className="text-center py-12 bg-white rounded-2xl border border-dashed border-gray-300 text-gray-400"
                      >
                        Please select an agent to view their production.
                      </motion.div>
                    ) : filteredEntries.length === 0 ? (
                      <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        className="text-center py-12 bg-white rounded-2xl border border-dashed border-gray-300 text-gray-400"
                      >
                        No entries found for this date.
                      </motion.div>
                    ) : (
                      filteredEntries.map((entry) => (
                        <motion.div
                          key={entry.id}
                          initial={{ opacity: 0, y: 10 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, scale: 0.95 }}
                          className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm flex items-center justify-between group hover:border-blue-200 transition-colors"
                        >
                          <div className="flex items-center gap-4">
                            <div className="w-10 h-10 rounded-full bg-blue-50 flex items-center justify-center text-blue-600">
                              <FileText size={18} />
                            </div>
                            <div className="flex-1">
                              <div className="flex items-center gap-2">
                                <h3 className="font-medium text-gray-900">{entry.taskName}</h3>
                                {entry.identifier && (
                                  <span className="text-[10px] font-bold bg-blue-50 text-blue-600 px-1.5 py-0.5 rounded border border-blue-100 uppercase tracking-tight">
                                    {entry.identifier}
                                  </span>
                                )}
                              </div>
                              <p className="text-sm text-gray-600 mt-1 line-clamp-1">{entry.actionTaken}</p>
                              <div className="flex items-center gap-3 mt-2">
                                <span className="text-xs text-gray-500 flex items-center gap-1">
                                  <Clock size={12} /> {entry.startTime} - {entry.endTime}
                                </span>
                                <span className="text-xs text-gray-400">•</span>
                                <span className="text-xs text-gray-500">{entry.files} files</span>
                                <span className="text-xs text-gray-400">•</span>
                                <span className="text-xs font-medium text-blue-600">
                                  {calculateMinutes(entry.startTime, entry.endTime)} mins
                                </span>
                              </div>
                            </div>
                          </div>
                          <button
                            onClick={() => removeEntry(entry.id)}
                            className="p-2 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-all opacity-0 group-hover:opacity-100"
                          >
                            <Trash2 size={18} />
                          </button>
                        </motion.div>
                      ))
                    )}
                  </AnimatePresence>
                </div>
              </section>
            </div>

            {/* Right Column: Summary Report */}
            <div className="lg:col-span-5">
              <div className="sticky top-24 space-y-6">
                <section className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm overflow-hidden relative">
                  <div className="absolute top-0 right-0 p-8 opacity-5 pointer-events-none">
                    <BarChart3 size={120} />
                  </div>
                  
                  <div className="flex items-center justify-between mb-8">
                    <div className="flex items-center gap-2">
                      <BarChart3 size={18} className="text-blue-600" />
                      <h2 className="font-semibold text-gray-800">Daily Summary</h2>
                    </div>
                    {filteredEntries.length > 0 && (
                      <button
                        onClick={() => setShowReport(!showReport)}
                        className="text-xs font-bold text-blue-600 hover:underline flex items-center gap-1"
                      >
                        {showReport ? 'Hide Details' : 'View Full Report'}
                        <ChevronRight size={14} className={showReport ? 'rotate-90 transition-transform' : 'transition-transform'} />
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-4 mb-6">
                    <div className="bg-blue-50 p-4 rounded-xl border border-blue-100">
                      <span className="block text-[10px] font-bold text-blue-400 uppercase tracking-wider mb-1">Total Productive</span>
                      <div className="flex items-baseline gap-1">
                        <span className="text-2xl font-bold text-blue-700">{totalMinutesAll}</span>
                        <span className="text-xs font-medium text-blue-500">mins</span>
                      </div>
                    </div>
                    <div className="bg-amber-50 p-4 rounded-xl border border-amber-100">
                      <span className="block text-[10px] font-bold text-amber-400 uppercase tracking-wider mb-1">Total Breaks</span>
                      <div className="flex items-baseline gap-1">
                        <span className="text-2xl font-bold text-amber-700">{totalBreakMinutes}</span>
                        <span className="text-xs font-medium text-amber-500">mins</span>
                      </div>
                    </div>
                  </div>

                  {/* Summary Table */}
                  {productiveSummary.length > 0 && (
                    <div className="mb-8 bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                      <div className="p-4 border-b border-gray-100 bg-gray-50/50 flex items-center justify-between">
                        <h3 className="text-xs font-bold text-gray-900 uppercase tracking-wider">Production Summary</h3>
                        <div className="px-2 py-1 bg-blue-100 text-blue-700 rounded text-[10px] font-bold">
                          FTE: {(totalMinutesAll / 420).toFixed(2)}
                        </div>
                      </div>
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="text-[10px] font-bold text-gray-400 uppercase tracking-wider bg-gray-50/30">
                            <th className="px-4 py-3 text-center">Task Category</th>
                            <th className="px-4 py-3 text-center">Files</th>
                            <th className="px-4 py-3 text-center">Duration</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-50">
                          {productiveSummary.map((item, idx) => (
                            <tr key={idx} className="hover:bg-gray-50/50 transition-colors">
                              <td className="px-4 py-3 text-center font-medium text-gray-700">{item.taskName}</td>
                              <td className="px-4 py-3 text-center text-gray-500">{item.totalFiles}</td>
                              <td className="px-4 py-3 text-center font-semibold text-blue-600">{item.totalMinutes}m</td>
                            </tr>
                          ))}
                          <tr className="bg-blue-50/30 font-bold">
                            <td className="px-4 py-3 text-center text-blue-700">Total</td>
                            <td className="px-4 py-3 text-center text-blue-700">{totalFilesAll}</td>
                            <td className="px-4 py-3 text-center text-blue-700">{totalMinutesAll}m</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Breaks Table */}
                  {breakSummary.length > 0 && (
                    <div className="mb-8 bg-white rounded-2xl border border-amber-100 shadow-sm overflow-hidden">
                      <div className="p-4 border-b border-amber-50 bg-amber-50/30 flex items-center justify-between">
                        <h3 className="text-xs font-bold text-amber-900 uppercase tracking-wider">Break Summary</h3>
                        <div className="px-2 py-1 bg-amber-100 text-amber-700 rounded text-[10px] font-bold">
                          Total: {totalBreakMinutes}m
                        </div>
                      </div>
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="text-[10px] font-bold text-amber-400 uppercase tracking-wider bg-amber-50/10">
                            <th className="px-4 py-3 text-center">Break Type</th>
                            <th className="px-4 py-3 text-center">Duration</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-amber-50">
                          {breakSummary.map((item, idx) => (
                            <tr key={idx} className="hover:bg-amber-50/20 transition-colors">
                              <td className="px-4 py-3 text-center font-medium text-amber-800">{item.taskName}</td>
                              <td className="px-4 py-3 text-center font-semibold text-amber-600">{item.totalMinutes}m</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <AnimatePresence>
                    {showReport && filteredEntries.length > 0 && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        className="overflow-hidden"
                      >
                        <div className="border-t border-gray-100 pt-6 mt-2">
                          <table className="w-full text-left text-sm">
                            <thead>
                              <tr className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                                <th className="pb-3 font-bold">Ref / Task</th>
                                <th className="pb-3 font-bold">Action Taken</th>
                                <th className="pb-3 font-bold text-center">Files</th>
                                <th className="pb-3 font-bold text-right">Time</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-50">
                              {filteredEntries.map((item, idx) => (
                                <tr key={idx} className="group">
                                  <td className="py-3 pr-4">
                                    <div className="font-bold text-blue-600 text-[10px] uppercase">{item.identifier || 'N/A'}</div>
                                    <div className="font-medium text-gray-700">{item.taskName}</div>
                                  </td>
                                  <td className="py-3 pr-4 text-gray-500 text-xs leading-relaxed max-w-[150px] truncate" title={item.actionTaken}>
                                    {item.actionTaken}
                                  </td>
                                  <td className="py-3 text-center text-gray-500">{item.files}</td>
                                  <td className="py-3 text-right font-semibold text-blue-600 whitespace-nowrap">
                                    {calculateMinutes(item.startTime, item.endTime)}m
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          
                          <div className="flex gap-2 mt-6">
                            <button 
                              onClick={copySummaryToClipboard}
                              className={`flex-1 py-2.5 border rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 ${copied ? 'bg-emerald-50 border-emerald-200 text-emerald-600' : 'bg-blue-50 border-blue-100 text-blue-600 hover:bg-blue-100'}`}
                              title="Copy summary table for email"
                            >
                              {copied ? <Check size={14} /> : <Copy size={14} />}
                              {copied ? 'Copied!' : 'Copy Summary'}
                            </button>
                            <button 
                              onClick={exportToCSV}
                              className="flex-1 py-2.5 bg-blue-600 text-white rounded-xl text-xs font-bold hover:bg-blue-700 transition-colors flex items-center justify-center gap-2 shadow-sm"
                            >
                              <Download size={14} />
                              Download CSV
                            </button>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {!showReport && filteredEntries.length > 0 && (
                    <div className="text-center py-4">
                      <p className="text-xs text-gray-400">Click "View Full Report" to see the task breakdown.</p>
                    </div>
                  )}

                  {filteredEntries.length === 0 && (
                    <div className="text-center py-8">
                      <p className="text-sm text-gray-400 italic">Add tasks to see your daily summary.</p>
                    </div>
                  )}
                </section>

                {/* Quick Tips */}
                <section className="bg-gradient-to-br from-blue-600 to-blue-700 rounded-2xl p-6 text-white shadow-lg shadow-blue-200">
                  <h3 className="font-semibold mb-2 flex items-center gap-2">
                    <CheckCircle2 size={18} />
                    Manager's Tip
                  </h3>
                  <p className="text-sm text-blue-50 opacity-90 leading-relaxed">
                    Consistent reporting helps the team identify bottlenecks and celebrate productivity milestones. Review your summary daily to optimize workflows.
                  </p>
                </section>
              </div>
            </div>
          </div>
        )}
        </>
      )}
    </main>

    <AnimatePresence>
      {activeBreak && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
        >
          <motion.div
            initial={{ scale: 0.9, y: 20 }}
            animate={{ scale: 1, y: 0 }}
            exit={{ scale: 0.9, y: 20 }}
            className="bg-white rounded-3xl shadow-2xl max-w-sm w-full overflow-hidden border border-amber-100"
          >
            <div className="bg-amber-500 p-8 text-white text-center relative overflow-hidden">
              <div className="absolute top-0 left-0 w-full h-full opacity-10 pointer-events-none">
                <Coffee size={200} className="absolute -top-10 -left-10 rotate-12" />
              </div>
              
              <div className="relative z-10">
                <div className="w-20 h-20 bg-white/20 rounded-full flex items-center justify-center mx-auto mb-4 backdrop-blur-md">
                  <Timer size={40} className="animate-pulse" />
                </div>
                <h2 className="text-2xl font-black uppercase tracking-tighter mb-1">{activeBreak.type}</h2>
                <p className="text-amber-100 text-sm font-medium opacity-80 uppercase tracking-widest">Break in Progress</p>
              </div>
            </div>
            
            <div className="p-8 text-center">
              <div className="mb-8">
                <p className="text-5xl font-mono font-black text-gray-900 tracking-tighter tabular-nums">
                  {formatTime(elapsedSeconds)}
                </p>
                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-[0.2em] mt-2">Elapsed Time</p>
              </div>
              
              <button
                onClick={stopBreak}
                className="w-full py-4 bg-gray-900 text-white rounded-2xl font-black uppercase tracking-widest hover:bg-black transition-all flex items-center justify-center gap-3 shadow-xl shadow-gray-200 group"
              >
                <StopCircle size={24} className="group-hover:scale-110 transition-transform text-red-500" />
                Stop Break
              </button>
              
              <p className="mt-6 text-[10px] text-gray-400 font-medium leading-relaxed italic">
                "Take a deep breath. You're doing great."
              </p>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>

      {/* Print Styles */}
      <style>{`
        @media print {
          header, form, button, .lg\\:col-span-7, .text-xs, .QuickTips, .p-4.bg-amber-50 {
            display: none !important;
          }
          main {
            display: block !important;
            max-width: 100% !important;
            padding: 0 !important;
            margin: 0 !important;
          }
          .lg\\:col-span-5 {
            width: 100% !important;
            display: block !important;
          }
          .bg-white {
            border: none !important;
            box-shadow: none !important;
            padding: 0 !important;
          }
          table {
            width: 100% !important;
            border-collapse: collapse !important;
            margin-top: 20px !important;
          }
          th, td {
            border-bottom: 1px solid #eee !important;
            padding: 12px !important;
            text-align: left !important;
          }
          .text-blue-600 {
            color: #2563eb !important;
          }
          .font-bold {
            font-weight: 700 !important;
          }
          h2 {
            font-size: 24px !important;
            margin-bottom: 10px !important;
          }
        }
      `}</style>
    </div>
  );
}
