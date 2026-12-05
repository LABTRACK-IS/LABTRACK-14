import { createPortal } from 'react-dom';
import React, { useEffect, useState, useCallback } from 'react';
import {
  X, ShieldCheck, Users, Upload, Plus, Search, Trash2,
  CheckCircle2, AlertCircle, Key, UserPlus, FileSpreadsheet,
  Loader2, RefreshCw, Eye, EyeOff
} from 'lucide-react';
import apiClient from '@/lib/api-client';

interface RosterItem {
  institutionalId: string;
  firstName: string;
  lastName: string;
  fullName: string;
  email: string;
  userCategory: 'INSTRUCTOR' | 'STUDENT' | string;
  department: string;
  isActive: boolean;
  isClaimed: boolean;
}

interface InstitutionalAuthorityModalProps {
  isOpen: boolean;
  initialTab?: 'roster' | 'provision';
  onClose: () => void;
  onSuccess?: (message: string) => void;
}

export const InstitutionalAuthorityModal: React.FC<InstitutionalAuthorityModalProps> = ({
  isOpen,
  initialTab = 'roster',
  onClose,
  onSuccess,
}) => {
  const [activeTab, setActiveTab] = useState<'roster' | 'provision'>(initialTab);

  // Roster state
  const [roster, setRoster] = useState<RosterItem[]>([]);
  const [loadingRoster, setLoadingRoster] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [rosterError, setRosterError] = useState('');
  const [rosterNotice, setRosterNotice] = useState('');

  // Quick Add Roster Entry
  const [newId, setNewId] = useState('');
  const [newFirst, setNewFirst] = useState('');
  const [newLast, setNewLast] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newCategory, setNewCategory] = useState<'ADMIN' | 'INSTRUCTOR' | 'STUDENT'>('INSTRUCTOR');
  const [newDept, setNewDept] = useState('BS Information Systems');
  const [savingEntry, setSavingEntry] = useState(false);

  // CSV Bulk Import
  const [csvText, setCsvText] = useState('');
  const [showBulkBox, setShowBulkBox] = useState(false);
  const [importingCsv, setImportingCsv] = useState(false);

  // Provision Admin State
  const [admId, setAdmId] = useState('');
  const [admFirst, setAdmFirst] = useState('');
  const [admLast, setAdmLast] = useState('');
  const [admEmail, setAdmEmail] = useState('');
  const [admPassword, setAdmPassword] = useState('');
  const [admPin, setAdmPin] = useState('');
  const [admRole, setAdmRole] = useState<'ADMIN_TECHNICIAN' | 'ADMIN'>('ADMIN_TECHNICIAN');
  const [admDept, setAdmDept] = useState('Laboratory Operations');
  const [showAdmPass, setShowAdmPass] = useState(false);
  const [provisioning, setProvisioning] = useState(false);
  const [provisionError, setProvisionError] = useState('');
  const [provisionSuccess, setProvisionSuccess] = useState('');

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setRosterError('');
      setRosterNotice('');
      setProvisionError('');
      setProvisionSuccess('');
    }
  }, [isOpen, initialTab]);

  const fetchRoster = useCallback(async () => {
    setLoadingRoster(true);
    setRosterError('');
    try {
      const params: Record<string, string> = {};
      if (categoryFilter !== 'ALL') params.category = categoryFilter;
      if (searchTerm.trim()) params.search = searchTerm.trim();
      const res = await apiClient.get('/api/v1/admin/roster', { params });
      const data = res?.data?.data ?? res?.data ?? {};
      setRoster(Array.isArray(data.items) ? data.items : []);
    } catch (err: any) {
      setRosterError(err?.response?.data?.error?.message || err?.message || 'Failed to load official roster.');
    } finally {
      setLoadingRoster(false);
    }
  }, [categoryFilter, searchTerm]);

  useEffect(() => {
    if (isOpen && activeTab === 'roster') {
      fetchRoster();
    }
  }, [isOpen, activeTab, fetchRoster]);

  if (!isOpen) return null;

  const handleAddRoster = async (e: React.FormEvent) => {
    e.preventDefault();
    setRosterError('');
    setRosterNotice('');
    setSavingEntry(true);
    try {
      await apiClient.post('/api/v1/admin/roster', {
        institutionalId: newId.trim().toUpperCase(),
        firstName: newFirst.trim(),
        lastName: newLast.trim(),
        email: newEmail.trim(),
        userCategory: newCategory,
        department: newDept.trim() || 'BS Information Systems',
      });
      const savedId = newId.trim().toUpperCase();
      setNewId('');
      setNewFirst('');
      setNewLast('');
      setNewEmail('');
      setRosterNotice(`Added ${savedId} (${newCategory}) to the official university roster.`);
      onSuccess?.(`Roster entry ${savedId} saved.`);
      fetchRoster();
    } catch (err: any) {
      setRosterError(err?.response?.data?.error?.message || err?.message || 'Failed to save roster record.');
    } finally {
      setSavingEntry(false);
    }
  };

  const handleCsvImport = async () => {
    setRosterError('');
    setRosterNotice('');
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.toLowerCase().startsWith('institutionalid'));

    if (lines.length === 0) {
      setRosterError('Paste at least one CSV line: ID,FirstName,LastName,Email,INSTRUCTOR|STUDENT,Department');
      return;
    }

    const records = lines.map((line) => {
      const parts = line.split(',').map((p) => p.trim());
      return {
        institutionalId: (parts[0] || '').toUpperCase(),
        firstName: parts[1] || '',
        lastName: parts[2] || '',
        email: parts[3] || '',
        userCategory: (parts[4] || 'STUDENT').toUpperCase(),
        department: parts[5] || 'BS Information Systems',
      };
    });

    setImportingCsv(true);
    try {
      const res = await apiClient.post('/api/v1/admin/roster/bulk-import', { records });
      const data = res?.data?.data ?? res?.data ?? {};
      setRosterNotice(`Bulk import complete: ${data.imported ?? records.length} imported, ${data.skipped ?? 0} skipped.`);
      setCsvText('');
      setShowBulkBox(false);
      onSuccess?.(`Imported ${data.imported ?? records.length} university roster records.`);
      fetchRoster();
    } catch (err: any) {
      setRosterError(err?.response?.data?.error?.message || err?.message || 'Bulk CSV import failed.');
    } finally {
      setImportingCsv(false);
    }
  };

  const handleDeactivateRoster = async (id: string) => {
    try {
      await apiClient.delete(`/api/v1/admin/roster/${encodeURIComponent(id)}`);
      setRosterNotice(`Deactivated roster ID ${id}.`);
      fetchRoster();
    } catch (err: any) {
      setRosterError(err?.response?.data?.error?.message || 'Failed to deactivate roster ID.');
    }
  };

  const handleProvisionAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setProvisionError('');
    setProvisionSuccess('');

    if (admPin.length !== 6) {
      setProvisionError('Admin Authority PIN must be exactly 6 numeric digits.');
      return;
    }

    setProvisioning(true);
    try {
      const res = await apiClient.post('/api/v1/admin/roster/provision-admin', {
        institutionalId: admId.trim() || null,
        firstName: admFirst.trim(),
        lastName: admLast.trim(),
        email: admEmail.trim().toLowerCase(),
        password: admPassword,
        pin: admPin.trim(),
        role: admRole,
        department: admDept.trim(),
      });
      const created = res?.data?.data ?? res?.data ?? {};
      const msg = `Provisioned ${created.role || admRole} (${created.institutionalId || 'ADM'}) ? ${created.email || admEmail}`;
      setProvisionSuccess(msg);
      onSuccess?.(msg);
      setAdmId('');
      setAdmFirst('');
      setAdmLast('');
      setAdmEmail('');
      setAdmPassword('');
      setAdmPin('');
    } catch (err: any) {
      setProvisionError(err?.response?.data?.error?.message || err?.message || 'Failed to provision admin account.');
    } finally {
      setProvisioning(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/75 backdrop-blur-md p-3 sm:p-6">
      <div className="relative w-full max-w-4xl max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-500/20 border border-indigo-400/40 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5 text-cyan-300" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-black tracking-tight">
                Institutional Authority & Official University Roster
              </h3>
              <p className="text-[11px] text-slate-300">
                Manage authorized Student/Instructor IDs (SSAMM Mirror) & provision Admin/Technician credentials
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Switcher Tabs */}
        <div className="flex border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 px-6 pt-3 gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('roster')}
            className={`px-4 py-2.5 rounded-t-xl text-xs font-extrabold flex items-center gap-2 border-b-2 transition-all ${
              activeTab === 'roster'
                ? 'bg-white dark:bg-slate-900 text-blue-600 border-blue-600'
                : 'text-slate-500 border-transparent hover:text-slate-800'
            }`}
          >
            <Users className="w-4 h-4" /> Official University Roster (Instructors & Students)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('provision')}
            className={`px-4 py-2.5 rounded-t-xl text-xs font-extrabold flex items-center gap-2 border-b-2 transition-all ${
              activeTab === 'provision'
                ? 'bg-white dark:bg-slate-900 text-indigo-600 border-indigo-600'
                : 'text-slate-500 border-transparent hover:text-slate-800'
            }`}
          >
            <UserPlus className="w-4 h-4" /> Provision Admin / Technician
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {activeTab === 'roster' ? (
            <>
              {rosterError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" /> {rosterError}
                </div>
              )}
              {rosterNotice && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" /> {rosterNotice}
                </div>
              )}

              {/* Quick Add Single ID Form */}
              <form onSubmit={handleAddRoster} className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-black text-slate-800 dark:text-slate-100 uppercase tracking-wide flex items-center gap-1.5">
                    <Plus className="w-4 h-4 text-blue-600" /> Register Official University ID
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowBulkBox(!showBulkBox)}
                    className="px-3 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[11px] font-bold flex items-center gap-1.5"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" /> {showBulkBox ? 'Hide CSV Bulk Import' : 'CSV Bulk Import'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    value={newId}
                    onChange={(e) => setNewId(e.target.value.toUpperCase())}
                    placeholder="ID Number (e.g., FAC-2026-104)"
                    className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-mono font-bold uppercase bg-white text-slate-900"
                    required
                  />
                  <input
                    value={newFirst}
                    onChange={(e) => setNewFirst(e.target.value)}
                    placeholder="First Name"
                    className="px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white text-slate-900"
                    required
                  />
                  <input
                    value={newLast}
                    onChange={(e) => setNewLast(e.target.value)}
                    placeholder="Last Name"
                    className="px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white text-slate-900"
                    required
                  />
                  <input
                    type="email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="Institutional Email (optional)"
                    className="px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white text-slate-900"
                  />
                  <select
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value as 'ADMIN' | 'INSTRUCTOR' | 'STUDENT')}
                    className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white text-slate-900"
                  >
                    <option value="ADMIN">ADMIN (Pre-Authorized Admin / Tech)</option>
                    <option value="INSTRUCTOR">INSTRUCTOR (Faculty Activation)</option>
                    <option value="STUDENT">STUDENT (Passwordless QR)</option>
                  </select>
                  <div className="flex gap-2">
                    <input
                      value={newDept}
                      onChange={(e) => setNewDept(e.target.value)}
                      placeholder="Department / Program"
                      className="flex-1 px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white text-slate-900"
                    />
                    <button
                      type="submit"
                      disabled={savingEntry}
                      className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shrink-0 disabled:opacity-60"
                    >
                      {savingEntry ? '...' : 'Add'}
                    </button>
                  </div>
                </div>
              </form>

              {/* CSV Bulk Import Box */}
              {showBulkBox && (
                <div className="p-4 rounded-2xl bg-indigo-50/70 border border-indigo-200 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-indigo-900 flex items-center gap-1.5">
                      <Upload className="w-4 h-4" /> Paste CSV Rows (SSAMM / Registrar Export)
                    </span>
                    <span className="text-[10px] font-mono text-indigo-700">
                      ID,FirstName,LastName,Email,INSTRUCTOR|STUDENT,Department
                    </span>
                  </div>
                  <textarea
                    rows={4}
                    value={csvText}
                    onChange={(e) => setCsvText(e.target.value)}
                    placeholder={"FAC-2026-105,Ana,Lopez,ana.lopez@jrmsu.edu.ph,INSTRUCTOR,BS Information Systems\n2023-01010,Kevin,Cruz,2023-01010@jrmsu.edu.ph,STUDENT,BS Information Systems"}
                    className="w-full p-3 rounded-xl border border-indigo-200 bg-white text-xs font-mono text-slate-800"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleCsvImport}
                      disabled={importingCsv}
                      className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-60"
                    >
                      {importingCsv ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                      Import Roster Records
                    </button>
                  </div>
                </div>
              )}

              {/* Search & Filter */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Search ID number, name, or email..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-xs bg-white text-slate-900"
                  />
                </div>
                {(['ALL', 'ADMIN', 'INSTRUCTOR', 'STUDENT'] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`px-3 py-2 rounded-xl text-xs font-bold border transition-all ${
                      categoryFilter === cat
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={fetchRoster}
                  className="p-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-600"
                  title="Refresh Roster"
                >
                  <RefreshCw className={`w-4 h-4 ${loadingRoster ? 'animate-spin' : ''}`} />
                </button>
              </div>

              {/* Roster Table */}
              <div className="rounded-2xl border border-slate-200 overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 text-slate-600 uppercase text-[10px] font-black">
                    <tr>
                      <th className="px-4 py-2.5">ID Number</th>
                      <th className="px-4 py-2.5">Name & Email</th>
                      <th className="px-4 py-2.5">Category</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {loadingRoster ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                          Loading official university roster...
                        </td>
                      </tr>
                    ) : roster.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                          No roster entries found.
                        </td>
                      </tr>
                    ) : (
                      roster.map((item) => (
                        <tr key={item.institutionalId} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5 font-mono font-bold text-slate-900">{item.institutionalId}</td>
                          <td className="px-4 py-2.5">
                            <p className="font-bold text-slate-900">{item.fullName}</p>
                            <p className="text-[11px] text-slate-500">{item.email} ? {item.department}</p>
                          </td>
                          <td className="px-4 py-2.5">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                              item.userCategory === 'ADMIN'
                                ? 'bg-indigo-100 text-indigo-700'
                                : item.userCategory === 'INSTRUCTOR'
                                  ? 'bg-blue-100 text-blue-700'
                                  : 'bg-emerald-100 text-emerald-700'
                            }`}>
                              {item.userCategory}
                            </span>
                          </td>
                          <td className="px-4 py-2.5">
                            {!item.isActive ? (
                              <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[10px] font-bold">INACTIVE</span>
                            ) : item.isClaimed ? (
                              <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 text-[10px] font-bold">ACTIVATED</span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">READY TO CLAIM</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {item.isActive && (
                              <button
                                type="button"
                                onClick={() => handleDeactivateRoster(item.institutionalId)}
                                className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50"
                                title="Deactivate ID"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            /* PROVISION ADMIN / TECHNICIAN TAB */
            <form onSubmit={handleProvisionAdmin} className="max-w-xl mx-auto space-y-4">
              <div className="p-4 rounded-2xl bg-indigo-50 border border-indigo-200 text-xs text-indigo-900 leading-relaxed">
                <strong>Strict Administrative Authority:</strong> Public self-registration for Administrators and Technicians is permanently disabled. Only currently authenticated Administrators can provision new Admin credentials here ? every creation is immutably logged in <span className="font-mono font-bold">security.access_events</span>.
              </div>

              {provisionError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" /> {provisionError}
                </div>
              )}
              {provisionSuccess && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" /> {provisionSuccess}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">Admin ID (Optional ? Auto-Generated)</label>
                  <input
                    value={admId}
                    onChange={(e) => setAdmId(e.target.value.toUpperCase())}
                    placeholder="e.g., ADM-2026-010"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs font-mono font-bold uppercase bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">Authority Role</label>
                  <select
                    value={admRole}
                    onChange={(e) => setAdmRole(e.target.value as 'ADMIN_TECHNICIAN' | 'ADMIN')}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs font-bold bg-white text-slate-900"
                  >
                    <option value="ADMIN_TECHNICIAN">Admin / Lab Technician (Unified)</option>
                    <option value="ADMIN">System Administrator (Root)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">First Name</label>
                  <input
                    value={admFirst}
                    onChange={(e) => setAdmFirst(e.target.value)}
                    placeholder="First Name"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs bg-white text-slate-900"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">Last Name</label>
                  <input
                    value={admLast}
                    onChange={(e) => setAdmLast(e.target.value)}
                    placeholder="Last Name"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs bg-white text-slate-900"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">Official Email</label>
                  <input
                    type="email"
                    value={admEmail}
                    onChange={(e) => setAdmEmail(e.target.value)}
                    placeholder="admin.staff@jrmsu.edu.ph"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs bg-white text-slate-900"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">Department / Unit</label>
                  <input
                    value={admDept}
                    onChange={(e) => setAdmDept(e.target.value)}
                    placeholder="Laboratory Operations"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">Initial Password</label>
                  <div className="relative">
                    <input
                      type={showAdmPass ? 'text' : 'password'}
                      value={admPassword}
                      onChange={(e) => setAdmPassword(e.target.value)}
                      placeholder="Min. 6 characters"
                      className="w-full px-3 pr-9 py-2.5 rounded-xl border border-slate-300 text-xs bg-white text-slate-900"
                      required
                      minLength={6}
                    />
                    <button
                      type="button"
                      onClick={() => setShowAdmPass(!showAdmPass)}
                      className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
                    >
                      {showAdmPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">6-Digit Admin Authority PIN</label>
                  <div className="relative">
                    <Key className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type="password"
                      maxLength={6}
                      inputMode="numeric"
                      value={admPin}
                      onChange={(e) => setAdmPin(e.target.value.replace(/\D/g, ''))}
                      placeholder="??????"
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-300 text-xs tracking-widest bg-white text-slate-900"
                      required
                      minLength={6}
                    />
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={provisioning}
                className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-black shadow-lg flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {provisioning ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                {provisioning ? 'Provisioning Authorized Admin...' : 'Provision Admin / Technician Account'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

export default InstitutionalAuthorityModal;
