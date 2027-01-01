import React, { useEffect, useState, useRef, useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../services/api-client.js';
import { noAnswerMessage, serverMessage, type ErrorBody } from '../utils/server-message.js';
import { useAuthStore } from '../store/auth.js';
import { useTheme } from '../store/theme.js';
import { useI18nStore } from '../store/i18n.js';
import { useIsMobile } from '../hooks/useIsMobile.js';
import Header from '../components/Layout/Header.js';
import ShareDialog from '../components/Projects/ShareDialog.js';
import { chooseDialog, confirmDialog, promptDialog } from '../components/ConfirmDialog.js';
import { plmProjectUrl } from '../config/payanda.js';
import { loadEditor, preloadEditorWhenIdle } from './lazy-pages.js';
import type { OpenedProject } from './NewPlanProjectPage.js';
import type { Project, SysMLFile, Startup, ProjectType, ProjectShareInvitation, ProjectShareAwaiting } from '@systemodel/shared-types';

// ─── Context Menu ────────────────────────────────────────────────────────────

interface ContextMenuItem { label: string; onClick: () => void; danger?: boolean }
interface ContextMenuState { x: number; y: number; items: ContextMenuItem[] }

function ContextMenu({ menu, onClose }: { menu: ContextMenuState; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const t = useTheme();
  useEffect(() => {
    const handle = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', handle);
    return () => document.removeEventListener('mousedown', handle);
  }, [onClose]);

  // The keyboard starts on the first item; whatever had the focus gets it back.
  const opener = useRef(document.activeElement as HTMLElement | null);
  useEffect(() => { (ref.current?.firstElementChild as HTMLElement | null)?.focus({ preventScroll: true }); }, []);
  const choose = (item: ContextMenuItem) => { opener.current?.focus({ preventScroll: true }); item.onClick(); onClose(); };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const all = Array.from(ref.current?.children ?? []) as HTMLElement[];
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') all[(at + 1) % all.length].focus();
    else if (e.key === 'ArrowUp') all[(at <= 0 ? all.length : at) - 1].focus();
    else if ((e.key === 'Enter' || e.key === ' ') && at >= 0) choose(menu.items[at]);
    else if (e.key === 'Escape' || e.key === 'Tab') { opener.current?.focus({ preventScroll: true }); onClose(); }
    else return;
    e.preventDefault();
  };

  return (
    <div
      ref={ref}
      role="menu"
      onKeyDown={onKeyDown}
      style={{
        position: 'fixed', left: menu.x, top: menu.y, zIndex: 9999,
        background: t.bgSecondary, border: `1px solid ${t.btnBorder}`, borderRadius: 4,
        boxShadow: t.shadow, minWidth: 140, padding: '4px 0',
      }}
    >
      {menu.items.map((item, i) => (
        <div
          key={i}
          role="menuitem"
          tabIndex={-1}
          onClick={() => choose(item)}
          style={{
            padding: '6px 16px', fontSize: 12, cursor: 'pointer',
            color: item.danger ? t.error : t.text,
          }}
          onMouseEnter={(e) => { e.currentTarget.style.background = t.accentBg; }}
          onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
        >
          {item.label}
        </div>
      ))}
    </div>
  );
}

/** Lets a row or card that is clicked be used with Enter and Space too; keys of a button inside it are left alone. */
function clickable(run: () => void, onKey?: (key: string) => boolean) {
  return {
    role: 'button',
    tabIndex: 0,
    onClick: run,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === 'Enter' || e.key === ' ') run();
      else if (!onKey?.(e.key)) return;
      e.preventDefault();
    },
  };
}

/** Downloads a file of the API; a refusal is an error with the server's reason, not a file. */
async function saveDownload(url: string, fileName: string): Promise<void> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${useAuthStore.getState().token}` } })
    .catch((err: unknown) => { throw new Error(noAnswerMessage(err) ?? String(err)); });
  if (!res.ok) {
    const body = await res.json().catch(() => null) as ErrorBody | null;
    throw new Error(serverMessage(body, res.status, true).text);
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(await res.blob());
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ─── Main Page ───────────────────────────────────────────────────────────────

/** Opens the right-click menu of a row or card on phones, which have no right click. */
function MoreButton({ label, color, onOpen, style }: {
  label: string; color: string; onOpen: (e: React.MouseEvent) => void; style?: React.CSSProperties;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(e) => {
        const box = e.currentTarget.getBoundingClientRect();
        // The menu opens at these coordinates: keep it inside the screen.
        onOpen({
          preventDefault: () => e.preventDefault(),
          stopPropagation: () => e.stopPropagation(),
          clientX: Math.max(8, box.right - 220),
          clientY: box.bottom,
        } as React.MouseEvent);
      }}
      style={{ background: 'none', border: 'none', color, fontSize: 20, width: 44, height: 44, flexShrink: 0, cursor: 'pointer', ...style }}
    >
      &#8943;
    </button>
  );
}

export default function ProjectsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const user = useAuthStore((s) => s.user);
  const isAdmin = user?.role === 'admin';
  const t = useTheme();
  const { t: tr } = useTranslation();
  const language = useI18nStore((s) => s.language);
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProject, setSelectedProject] = useState<Project | null>(null);
  const [files, setFiles] = useState<SysMLFile[]>([]);
  const [newProjectName, setNewProjectName] = useState('');
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [listFailed, setListFailed] = useState(false);
  const [notice, setNotice] = useState('');
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [projectFilter, setProjectFilter] = useState<'all' | 'SYSTEM' | 'STARTUP' | 'USER' | 'SHARED'>('all');
  const [shareTarget, setShareTarget] = useState<Project | null>(null);
  const [invitations, setInvitations] = useState<ProjectShareInvitation[]>([]);
  const [awaiting, setAwaiting] = useState<ProjectShareAwaiting[]>([]);
  const [userStartups, setUserStartups] = useState<Startup[]>([]);
  const [createTarget, setCreateTarget] = useState<'personal' | string>('personal'); // 'personal' or startupId

  const toggleCollapse = (id: string) =>
    setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }));

  const refreshProjects = async () => {
    try {
      const list = await api.projects.list();
      setProjects(list);
      setListFailed(false);
    } catch (e) {
      setListFailed(true);
      setError(e instanceof Error ? e.message : tr('projects.err_load_projects'));
    }
  };

  const refreshInvitations = () => {
    api.projectShares.invitations().then(setInvitations).catch(() => {});
    api.projectShares.awaitingConfirmation().then(setAwaiting).catch(() => {});
  };

  useEffect(() => {
    refreshProjects().finally(() => setLoading(false));
    api.startups.list().then(setUserStartups).catch(() => {});
    refreshInvitations();
  }, []);

  /** Files of this project can be changed by the user (view-only shares and, for non-admins, system projects cannot). */
  const canWrite = (p: Project | null) => !!p && (!p.isSystem || isAdmin) && p.shareRole !== 'VIEWER';
  /** Only the owner shares a personal project (the server enforces the same rule). */
  const canShare = (p: Project | null) => !!p && p.projectType === 'USER' && !p.isSystem && !p.shareRole && p.ownerId === user?.id;
  const openInPlm = (p: Project) => { if (p.payandaId) window.open(plmProjectUrl(p.payandaId), '_blank', 'noopener,noreferrer'); };

  const acceptInvitation = async (inv: ProjectShareInvitation) => {
    setError('');
    try {
      await api.projectShares.accept(inv.id);
      // Waits for the owner's confirmation; shown as such until then.
      setInvitations((prev) => prev.map((i) => (i.id === inv.id ? { ...i, status: 'AWAITING_OWNER' as const } : i)));
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('share.err_accept'));
      refreshInvitations();
    }
  };

  const withdrawAcceptance = async (inv: ProjectShareInvitation) => {
    if (!(await confirmDialog({ message: tr('share.confirm_withdraw', { name: inv.projectName }), danger: true }))) return;
    setError('');
    try {
      await api.projectShares.leave(inv.id);
      setInvitations((prev) => prev.filter((i) => i.id !== inv.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('share.err_withdraw'));
      refreshInvitations();
    }
  };

  const confirmAwaiting = async (a: ProjectShareAwaiting) => {
    setError('');
    try {
      await api.projects.shares.confirm(a.projectId, a.id);
      setAwaiting((prev) => prev.filter((x) => x.id !== a.id));
      await refreshProjects();
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('share.err_confirm'));
      refreshInvitations();
    }
  };

  const rejectAwaiting = async (a: ProjectShareAwaiting) => {
    if (!(await confirmDialog({ message: tr('share.confirm_remove', { email: a.email }), danger: true }))) return;
    setError('');
    try {
      await api.projects.shares.revoke(a.projectId, a.id);
      setAwaiting((prev) => prev.filter((x) => x.id !== a.id));
      await refreshProjects();
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('share.err_remove'));
      refreshInvitations();
    }
  };

  const declineInvitation = async (inv: ProjectShareInvitation) => {
    if (!(await confirmDialog({ message: tr('share.confirm_decline', { name: inv.projectName }), danger: true }))) return;
    setError('');
    try {
      await api.projectShares.decline(inv.id);
      setInvitations((prev) => prev.filter((i) => i.id !== inv.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('share.err_decline'));
      refreshInvitations();
    }
  };

  /** The project whose files are on screen: an answer about another one, arriving late, must not change them. */
  const shownProject = useRef<string | null>(null);
  const changeFiles = (projectId: string, change: (prev: SysMLFile[]) => SysMLFile[]) => {
    if (shownProject.current === projectId) setFiles(change);
  };

  const selectProject = async (project: Project) => {
    shownProject.current = project.id;
    setSelectedProject(project);
    setFiles([]);
    try {
      const f = await api.files.list(project.id);
      changeFiles(project.id, () => f);
    } catch (e) {
      if (shownProject.current === project.id) setError(e instanceof Error ? e.message : tr('projects.err_load_files'));
    }
  };

  // Coming from the plan form or a project's permanent address: open that project.
  useEffect(() => {
    const opened = location.state as OpenedProject | null;
    if (loading || !opened?.openProject) return;
    const project = findProject(projects, opened.openProject);
    if (project) {
      selectProject(project);
      if (opened.created !== undefined) setNotice(tr(opened.created ? 'plan_project.created' : 'plan_project.existing', { name: project.name }));
    } else {
      // Not in this list, e.g. an admin opening someone else's project.
      api.projects.get(opened.openProject).then(selectProject)
        .catch((e) => setError(e instanceof Error ? e.message : tr('projects.err_load_projects')));
    }
    navigate('.', { replace: true, state: null });
  }, [loading, location.state]);

  const createProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjectName.trim() || creating) return;
    setCreating(true);
    setError('');
    try {
      const projectType: ProjectType = createTarget === 'personal' ? 'USER' : 'STARTUP';
      const startupId = createTarget === 'personal' ? undefined : createTarget;
      await api.projects.create(newProjectName.trim(), undefined, undefined, projectType, startupId);
      await refreshProjects();
      setNewProjectName('');
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('projects.err_create_project'));
    } finally {
      setCreating(false);
    }
  };

  const createFile = async () => {
    if (!selectedProject) return;
    const baseName = await promptDialog({ message: tr('projects.prompt_file_name') });
    if (!baseName || !baseName.trim()) return;
    // Strip any extension the user typed — backend enforces .sysml anyway
    let name = baseName.trim().replace(/\.sysml$/i, '');
    const dotIdx = name.lastIndexOf('.');
    if (dotIdx > 0) name = name.slice(0, dotIdx);
    name = name.replace(/^\.+/, '');
    if (!name) { setError(tr('projects.err_invalid_file_name')); return; }
    const fullName = name + '.sysml';
    try {
      const pkgName = /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name) ? name : `'${name}'`;
      const content = `package ${pkgName} {\n  // SysML v2 model\n}\n`;
      const file = await api.files.create(selectedProject.id, fullName, content);
      changeFiles(selectedProject.id, (prev) => [...prev, file]);
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('projects.err_create_file'));
    }
  };

  const fileInputRef = useRef<HTMLInputElement>(null);

  const uploadFiles = async (fileList: FileList) => {
    if (!selectedProject) return;
    for (const file of Array.from(fileList)) {
      try {
        const content = await file.text();
        const name = file.name.endsWith('.sysml') ? file.name : `${file.name}.sysml`;
        const created = await api.files.create(selectedProject.id, name, content);
        changeFiles(selectedProject.id, (prev) => [...prev, created]);
      } catch (e) {
        setError(e instanceof Error ? e.message : tr('projects.err_upload_file', { name: file.name }));
      }
    }
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      uploadFiles(e.target.files);
      e.target.value = '';
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    if (!canWrite(selectedProject)) return;
    const droppedFiles = Array.from(e.dataTransfer.files).filter(
      (f) => f.name.endsWith('.sysml') || f.name.endsWith('.txt') || f.type === 'text/plain',
    );
    if (droppedFiles.length > 0) {
      const dt = new DataTransfer();
      droppedFiles.forEach((f) => dt.items.add(f));
      uploadFiles(dt.files);
    }
  };

  const [dragOver, setDragOver] = useState(false);
  const mobile = useIsMobile();

  // The list is on screen: fetch the editor before a file is clicked.
  useEffect(() => (loading ? undefined : preloadEditorWhenIdle()), [loading]);

  const openFile = (file: SysMLFile) => {
    navigate(`/projects/${selectedProject!.id}/files/${file.id}`);
  };

  // ─── Project actions ─────────────────────────────────────────────────────

  const createSubproject = async (parent: Project) => {
    const name = await promptDialog({ message: tr('projects.prompt_subproject_name') });
    if (!name?.trim()) return;
    try {
      await api.projects.create(name.trim(), undefined, parent.id);
      await refreshProjects();
      setCollapsed((prev) => ({ ...prev, [parent.id]: false }));
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('projects.err_create_subproject'));
    }
  };

  const renameProject = async (project: Project) => {
    const newName = await promptDialog({ message: tr('projects.prompt_rename_project'), value: project.name });
    if (!newName?.trim() || newName === project.name) return;
    try {
      const updated = await api.projects.rename(project.id, newName.trim());
      if (selectedProject?.id === project.id) setSelectedProject(updated);
      await refreshProjects();
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('projects.err_rename_project'));
    }
  };

  const deleteProject = async (project: Project) => {
    const hasChildren = project.children && project.children.length > 0;
    const msg = hasChildren
      ? tr('projects.confirm_delete_project_with_children', { name: project.name })
      : tr('projects.confirm_delete_project', { name: project.name });
    if (!(await confirmDialog({ message: msg, danger: true }))) return;
    try {
      await api.projects.delete(project.id);
      await refreshProjects();
      if (selectedProject?.id === project.id) {
        setSelectedProject(null);
        setFiles([]);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('projects.err_delete_project'));
    }
  };

  const togglePayandaLink = async (project: Project) => {
    const linked = !project.payandaLinked;
    const msg = linked
      ? tr('projects.confirm_payanda_link', { name: project.name })
      : tr('projects.confirm_payanda_unlink', { name: project.name });
    if (!(await confirmDialog({ message: msg, danger: !linked }))) return;
    try {
      const updated = await api.projects.setPayandaLink(project.id, linked);
      if (selectedProject?.id === project.id) setSelectedProject({ ...selectedProject, payandaLinked: updated.payandaLinked });
      await refreshProjects();
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('projects.err_payanda_link'));
    }
  };

  const leaveShare = async (project: Project) => {
    if (!project.shareId) return;
    if (!(await confirmDialog({ message: tr('share.confirm_leave', { name: project.name }), danger: true }))) return;
    try {
      await api.projectShares.leave(project.shareId);
      await refreshProjects();
      setSelectedProject(null);
      setFiles([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('share.err_leave'));
    }
  };

  const downloadProject = (project: Project) => {
    setError('');
    saveDownload(api.projects.download(project.id), `${project.name}.json`)
      .catch((e) => setError(e instanceof Error ? e.message : tr('projects.err_download_project')));
  };

  const onProjectContextMenu = useCallback((e: React.MouseEvent, project: Project) => {
    e.preventDefault();
    e.stopPropagation();
    if (project.isSystem && !isAdmin) {
      setContextMenu({
        x: e.clientX, y: e.clientY,
        items: [
          { label: tr('projects.menu_download'), onClick: () => downloadProject(project) },
        ],
      });
      return;
    }
    if (project.shareRole) {
      // Shared with the user: project-level actions stay with the owner.
      const items: ContextMenuItem[] = [
        { label: tr('projects.menu_download'), onClick: () => downloadProject(project) },
      ];
      if (project.payandaLinked && project.payandaId) {
        items.push({ label: tr('projects.menu_open_in_plm'), onClick: () => openInPlm(project) });
      }
      if (project.shareId) {
        items.push({ label: tr('share.menu_leave'), onClick: () => leaveShare(project), danger: true });
      }
      setContextMenu({ x: e.clientX, y: e.clientY, items });
      return;
    }
    const items: ContextMenuItem[] = [
      { label: tr('projects.menu_rename'), onClick: () => renameProject(project) },
    ];
    if (project.projectType === 'USER' && !project.isSystem && project.ownerId === user?.id) {
      items.push({ label: tr('share.menu_share'), onClick: () => setShareTarget(project) });
    }
    if (project.depth < 2) {
      items.push({ label: tr('projects.menu_new_subproject'), onClick: () => createSubproject(project) });
    }
    if (project.payandaLinked && project.payandaId) {
      items.push({ label: tr('projects.menu_open_in_plm'), onClick: () => openInPlm(project) });
    }
    items.push(
      {
        label: project.payandaLinked ? tr('projects.menu_payanda_unlink') : tr('projects.menu_payanda_link'),
        onClick: () => togglePayandaLink(project),
      },
      { label: tr('projects.menu_download'), onClick: () => downloadProject(project) },
      { label: tr('projects.menu_delete'), onClick: () => deleteProject(project), danger: true },
    );
    setContextMenu({ x: e.clientX, y: e.clientY, items });
  }, [projects, selectedProject, isAdmin, user]);

  // ─── File actions ────────────────────────────────────────────────────────

  const collectProjects = useCallback((nodes: Project[], prefix = ''): { id: string; label: string }[] => {
    const result: { id: string; label: string }[] = [];
    for (const p of nodes) {
      const label = prefix ? `${prefix} / ${p.name}` : p.name;
      if (canWrite(p)) result.push({ id: p.id, label });
      if (p.children?.length) {
        result.push(...collectProjects(p.children, label));
      }
    }
    return result;
  }, [isAdmin]);

  const moveFile = async (file: SysMLFile) => {
    if (!selectedProject) return;
    const targets = collectProjects(projects).filter((tt) => tt.id !== selectedProject.id);
    if (targets.length === 0) { setError(tr('projects.err_no_other_projects')); return; }
    const idx = await chooseDialog({ message: tr('projects.prompt_move_header'), options: targets.map((tt) => tt.label) });
    if (idx === null) return;
    try {
      await api.files.move(selectedProject.id, file.id, targets[idx].id);
      changeFiles(selectedProject.id, (prev) => prev.filter((f) => f.id !== file.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('projects.err_move_file'));
    }
  };

  const renameFile = async (file: SysMLFile) => {
    if (!selectedProject) return;
    // Show current base name (without .sysml) for editing
    const currentBase = file.name.replace(/\.sysml$/i, '');
    const newBase = await promptDialog({ message: tr('projects.prompt_rename_file'), value: currentBase });
    if (!newBase || !newBase.trim()) return;
    let name = newBase.trim().replace(/\.sysml$/i, '');
    const dotIdx = name.lastIndexOf('.');
    if (dotIdx > 0) name = name.slice(0, dotIdx);
    name = name.replace(/^\.+/, '');
    if (!name) { setError(tr('projects.err_invalid_file_name')); return; }
    const fullName = name + '.sysml';
    if (fullName === file.name) return;
    try {
      const updated = await api.files.rename(selectedProject.id, file.id, fullName);
      changeFiles(selectedProject.id, (prev) => prev.map((f) => (f.id === file.id ? updated : f)));
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('projects.err_rename_file'));
    }
  };

  const deleteFile = async (file: SysMLFile) => {
    if (!selectedProject) return;
    if (!(await confirmDialog({ message: tr('projects.confirm_delete_file', { name: file.name }), danger: true }))) return;
    try {
      await api.files.delete(selectedProject.id, file.id);
      changeFiles(selectedProject.id, (prev) => prev.filter((f) => f.id !== file.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('projects.err_delete_file'));
    }
  };

  const downloadFile = (file: SysMLFile) => {
    if (!selectedProject) return;
    setError('');
    saveDownload(api.files.download(selectedProject.id, file.id), file.name)
      .catch((e) => setError(e instanceof Error ? e.message : tr('projects.err_download_file')));
  };

  const copyFileToProject = async (file: SysMLFile) => {
    if (!selectedProject) return;
    // Only show user-owned (non-system) projects as targets
    const userProjects = collectProjects(projects.filter(p => !p.isSystem));
    if (userProjects.length === 0) { setError(tr('projects.err_create_project_first')); return; }
    const idx = await chooseDialog({ message: tr('projects.prompt_copy_header'), options: userProjects.map((tt) => tt.label) });
    if (idx === null) return;
    try {
      // Read the file content, then create a copy in the target project
      const sourceFile = await api.files.get(selectedProject.id, file.id);
      await api.files.create(userProjects[idx].id, file.name, sourceFile.content);
      refreshProjects();
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('projects.err_copy_file'));
    }
  };

  const onFileContextMenu = useCallback((e: React.MouseEvent, file: SysMLFile) => {
    e.preventDefault();
    e.stopPropagation();
    if (!canWrite(selectedProject)) {
      setContextMenu({
        x: e.clientX, y: e.clientY,
        items: [
          { label: tr('projects.menu_copy_to_my_project'), onClick: () => copyFileToProject(file) },
          { label: tr('projects.menu_download'), onClick: () => downloadFile(file) },
        ],
      });
      return;
    }
    setContextMenu({
      x: e.clientX, y: e.clientY,
      items: [
        { label: tr('projects.menu_rename'), onClick: () => renameFile(file) },
        { label: tr('projects.menu_move_to'), onClick: () => moveFile(file) },
        { label: tr('projects.menu_download'), onClick: () => downloadFile(file) },
        { label: tr('projects.menu_delete'), onClick: () => deleteFile(file), danger: true },
      ],
    });
  }, [selectedProject, isAdmin]);

  // ─── Project Tree Item ───────────────────────────────────────────────────

  // A function, not a component: a component made anew on every render would lose the keyboard focus.
  const projectRow = (project: Project, depth: number): React.ReactElement => {
    const hasChildren = project.children && project.children.length > 0;
    const isCollapsed = collapsed[project.id] ?? false;
    const isSelected = selectedProject?.id === project.id;

    const fold = (key: string) => {
      if (!hasChildren || key !== (isCollapsed ? 'ArrowRight' : 'ArrowLeft')) return false;
      toggleCollapse(project.id);
      return true;
    };

    return (
      <React.Fragment key={project.id}>
        <div
          {...clickable(() => selectProject(project), fold)}
          aria-current={isSelected}
          aria-expanded={hasChildren ? !isCollapsed : undefined}
          onContextMenu={(e) => onProjectContextMenu(e, project)}
          style={{
            paddingLeft: 12 + depth * 16,
            paddingRight: 12,
            paddingTop: 8,
            paddingBottom: 8,
            cursor: 'pointer',
            fontSize: 13,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            background: isSelected ? t.bgSelected : 'transparent',
            color: isSelected ? t.text : t.textSecondary,
            borderLeft: isSelected ? `2px solid ${t.info}` : '2px solid transparent',
          }}
          onMouseEnter={(e) => { if (!isSelected) e.currentTarget.style.background = t.bgTertiary; }}
          onMouseLeave={(e) => { if (!isSelected) e.currentTarget.style.background = 'transparent'; }}
        >
          {hasChildren ? (
            <span
              aria-hidden
              onClick={(e) => { e.stopPropagation(); toggleCollapse(project.id); }}
              style={{ cursor: 'pointer', fontSize: 9, width: 14, textAlign: 'center', userSelect: 'none', color: t.textSecondary }}
            >
              {isCollapsed ? '\u25B6' : '\u25BC'}
            </span>
          ) : (
            <span style={{ width: 14 }} />
          )}
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {project.name}
          </span>
          {project.projectType === 'STARTUP' && depth === 0 && (
            <span title={tr('projects.ent_badge_title')} style={{ fontSize: 9, background: t.warning, color: '#fff', borderRadius: 3, padding: '1px 4px', flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 2 }}>&#128274; ENT</span>
          )}
          {project.shareRole && depth === 0 && (
            <span
              title={tr('share.badge_shared_title', { owner: project.sharedBy?.name || project.sharedBy?.email || '', role: project.shareRole === 'EDITOR' ? tr('share.role_editor') : tr('share.role_viewer') })}
              style={{ fontSize: 9, border: `1px solid ${t.info}`, color: t.info, borderRadius: 3, padding: '0 4px', flexShrink: 0 }}
            >
              {project.shareRole === 'EDITOR' ? tr('share.badge_editor') : tr('share.badge_viewer')}
            </span>
          )}
          {!project.shareRole && (project.shareCount ?? 0) > 0 && (
            <span title={tr('share.badge_owner_title', { count: project.shareCount })} style={{ fontSize: 9, border: `1px solid ${t.textSecondary}`, color: t.textSecondary, borderRadius: 3, padding: '0 4px', flexShrink: 0 }}>
              {tr('share.badge_owner', { count: project.shareCount })}
            </span>
          )}
          {project.payandaLinked && (
            <span title={tr('projects.payanda_badge_title')} style={{ fontSize: 9, border: `1px solid ${t.textSecondary}`, color: t.textSecondary, borderRadius: 3, padding: '0 4px', flexShrink: 0 }}>Payanda</span>
          )}
          {(project._count?.files ?? 0) > 0 && (
            <span style={{ color: t.textDim, fontSize: 10, marginLeft: 'auto', flexShrink: 0 }}>
              {project._count!.files}
            </span>
          )}
          {mobile && (
            <MoreButton label={tr('projects.more_actions')} color={t.textSecondary} onOpen={(e) => onProjectContextMenu(e, project)}
              style={{ marginLeft: (project._count?.files ?? 0) > 0 ? 0 : 'auto', marginTop: -8, marginBottom: -8, marginRight: -12 }} />
          )}
        </div>
        {hasChildren && !isCollapsed && project.children!.map((child) => projectRow(child, depth + 1))}
      </React.Fragment>
    );
  };

  // The selected project as the latest list has it (share count and Payanda id change after a share or a link).
  const findProject = (nodes: Project[], id: string): Project | null => {
    for (const p of nodes) {
      if (p.id === id) return p;
      const hit = p.children?.length ? findProject(p.children, id) : null;
      if (hit) return hit;
    }
    return null;
  };
  const currentProject = selectedProject ? findProject(projects, selectedProject.id) ?? selectedProject : null;

  // ─── Render ──────────────────────────────────────────────────────────────

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', background: t.bg }}>
      <Header project={currentProject ?? undefined} />
      {contextMenu && <ContextMenu menu={contextMenu} onClose={() => setContextMenu(null)} />}
      {shareTarget && (
        <ShareDialog project={shareTarget} onClose={() => setShareTarget(null)} onChanged={() => { refreshProjects(); refreshInvitations(); }} />
      )}
      <div style={{ flex: 1, display: 'flex', flexDirection: mobile ? 'column' : 'row', overflow: 'hidden' }}>
        {/* Projects panel */}
        <div style={{
          ...(mobile ? { height: '45%', flexShrink: 0, borderBottom: `1px solid ${t.border}` } : { width: 280, borderRight: `1px solid ${t.border}` }),
          display: 'flex',
          flexDirection: 'column',
        }}>
          <div style={{ padding: '16px 16px 8px', borderBottom: `1px solid ${t.border}` }}>
            <div style={{ color: t.text, fontSize: 13, fontWeight: 600, marginBottom: 12 }}>{tr('projects.header')}</div>
            <form onSubmit={createProject} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input
                value={newProjectName}
                onChange={(e) => setNewProjectName(e.target.value)}
                placeholder={tr('projects.new_placeholder')}
                disabled={creating}
                style={{ flex: 1, minWidth: 100, background: t.bgSecondary, border: `1px solid ${t.border}`, borderRadius: 4, padding: '6px 8px', color: t.text, fontSize: 12, outline: 'none' }}
              />
              {userStartups.length > 0 && (
                <select
                  value={createTarget}
                  onChange={(e) => setCreateTarget(e.target.value)}
                  style={{ background: t.bgSecondary, border: `1px solid ${t.border}`, borderRadius: 4, padding: '4px 6px', color: t.text, fontSize: 11 }}
                >
                  <option value="personal">{tr('projects.personal_option')}</option>
                  {userStartups.map(s => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              )}
              <button
                type="submit"
                disabled={creating || !newProjectName.trim()}
                style={{ background: creating ? t.btnDisabled : t.accent, color: '#fff', border: 'none', borderRadius: 4, padding: '6px 10px', cursor: creating ? 'not-allowed' : 'pointer', fontSize: 12 }}
              >
                {creating ? '...' : '+'}
              </button>
            </form>
            {notice && <div role="status" style={{ marginTop: 8, color: t.success, fontSize: 11, overflowWrap: 'anywhere' }}>{notice}</div>}
            {error && (
              <div style={{ marginTop: 8, color: t.error, fontSize: 11, wordBreak: 'break-word' }}>
                {error}
                {listFailed && (
                  <button type="button" onClick={() => { setError(''); void refreshProjects(); }}
                    style={{ display: 'block', marginTop: 6, padding: '4px 10px', fontSize: 11, borderRadius: 4, cursor: 'pointer', border: `1px solid ${t.btnBorder}`, background: t.btnBg, color: t.text }}>{tr('project_address.retry')}</button>
                )}
              </div>
            )}
          </div>
          {invitations.length > 0 && (
            <div style={{ padding: '8px 12px', borderBottom: `1px solid ${t.border}`, background: t.accentBg }}>
              <div style={{ color: t.text, fontSize: 11, fontWeight: 600, marginBottom: 6 }}>{tr('share.invitations_header')}</div>
              {invitations.map((inv) => (
                <div key={inv.id} style={{ marginBottom: 8 }}>
                  <div style={{ color: t.text, fontSize: 12, wordBreak: 'break-word' }}>
                    {tr('share.invitation_text', {
                      who: inv.invitedBy.name ? `${inv.invitedBy.name} (${inv.invitedBy.email})` : inv.invitedBy.email,
                      name: inv.projectName,
                      role: inv.role === 'EDITOR' ? tr('share.role_editor') : tr('share.role_viewer'),
                    })}
                  </div>
                  {inv.status === 'AWAITING_OWNER' ? (
                    <div style={{ display: 'flex', gap: 6, marginTop: 4, alignItems: 'center' }}>
                      <span style={{ color: t.info, fontSize: 11 }}>{tr('share.waiting_for_owner')}</span>
                      <button onClick={() => withdrawAcceptance(inv)} style={{ background: t.btnBg, color: t.text, border: `1px solid ${t.btnBorder}`, borderRadius: 4, padding: '3px 10px', cursor: 'pointer', fontSize: 11 }}>
                        {tr('share.withdraw')}
                      </button>
                    </div>
                  ) : (
                  <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                    <button onClick={() => acceptInvitation(inv)} style={{ background: t.accent, color: '#fff', border: 'none', borderRadius: 4, padding: '3px 10px', cursor: 'pointer', fontSize: 11 }}>
                      {tr('share.accept')}
                    </button>
                    <button onClick={() => declineInvitation(inv)} style={{ background: t.btnBg, color: t.text, border: `1px solid ${t.btnBorder}`, borderRadius: 4, padding: '3px 10px', cursor: 'pointer', fontSize: 11 }}>
                      {tr('share.decline')}
                    </button>
                  </div>
                  )}
                </div>
              ))}
            </div>
          )}
          {awaiting.length > 0 && (
            <div style={{ padding: '8px 12px', borderBottom: `1px solid ${t.border}`, background: t.accentBg }}>
              <div style={{ color: t.text, fontSize: 11, fontWeight: 600, marginBottom: 6 }}>{tr('share.awaiting_header')}</div>
              {awaiting.map((a) => (
                <div key={a.id} style={{ marginBottom: 8 }}>
                  <div style={{ color: t.text, fontSize: 12, wordBreak: 'break-word' }}>
                    {tr('share.awaiting_text', {
                      who: a.userName ? `${a.userName} (${a.email})` : a.email,
                      name: a.projectName,
                      role: a.role === 'EDITOR' ? tr('share.role_editor') : tr('share.role_viewer'),
                    })}
                  </div>
                  <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                    <button onClick={() => confirmAwaiting(a)} style={{ background: t.accent, color: '#fff', border: 'none', borderRadius: 4, padding: '3px 10px', cursor: 'pointer', fontSize: 11 }}>
                      {tr('share.confirm')}
                    </button>
                    <button onClick={() => rejectAwaiting(a)} style={{ background: t.btnBg, color: t.text, border: `1px solid ${t.btnBorder}`, borderRadius: 4, padding: '3px 10px', cursor: 'pointer', fontSize: 11 }}>
                      {tr('share.reject')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {/* Filter pills */}
          <div style={{ display: 'flex', gap: 4, padding: '8px 12px', borderBottom: `1px solid ${t.border}`, flexWrap: 'wrap' }}>
            {(['all', 'SYSTEM', 'STARTUP', 'USER', 'SHARED'] as const)
              .filter(f => f !== 'SHARED' || projects.some(p => p.shareRole))
              .map(f => (
              <button
                key={f}
                onClick={() => setProjectFilter(f)}
                style={{
                  background: projectFilter === f ? t.accent : 'transparent',
                  color: projectFilter === f ? '#fff' : t.textSecondary,
                  border: `1px solid ${projectFilter === f ? t.accent : t.border}`,
                  borderRadius: 12, padding: '2px 10px', fontSize: 11, cursor: 'pointer',
                }}
              >
                {f === 'all' ? tr('projects.filter_all') : f === 'SYSTEM' ? tr('projects.filter_system') : f === 'STARTUP' ? tr('projects.filter_enterprise') : f === 'SHARED' ? tr('share.filter_shared') : tr('projects.filter_personal')}
              </button>
            ))}
          </div>
          <div style={{ flex: 1, overflowY: 'auto' }}>
            {loading && <div style={{ padding: 16, color: t.textMuted, fontSize: 13 }}>{tr('projects.loading')}</div>}
            {(() => {
              // Hide the system-examples root that does not match the UI
              // language ("Examples" in TR mode, "Örnekler" in EN mode).
              const hiddenSystemRoot = language === 'tr' ? 'Examples' : 'Örnekler';
              const isHiddenLangSystemRoot = (p: Project) =>
                p.projectType === 'SYSTEM' && !p.parentId && p.name === hiddenSystemRoot;

              const visible = projects.filter(p => !isHiddenLangSystemRoot(p));
              const filtered = projectFilter === 'all'
                ? visible
                : projectFilter === 'SHARED'
                  ? visible.filter(p => p.shareRole)
                  : visible.filter(p => p.projectType === projectFilter && !(projectFilter === 'USER' && p.shareRole));
              if (projectFilter === 'all') {
                // Group by type
                const system = filtered.filter(p => p.projectType === 'SYSTEM');
                const enterprise = filtered.filter(p => p.projectType === 'STARTUP');
                const personal = filtered.filter(p => p.projectType === 'USER' && !p.shareRole);
                const sharedWithMe = filtered.filter(p => p.shareRole);
                return (
                  <>
                    {system.length > 0 && (
                      <>
                        <div style={{ padding: '6px 12px', fontSize: 10, color: t.textMuted, textTransform: 'uppercase', letterSpacing: 0.5, background: t.bgTertiary }}>{tr('projects.section_system')}</div>
                        {system.map(p => projectRow(p, 0))}
                      </>
                    )}
                    {enterprise.length > 0 && (
                      <>
                        <div style={{ padding: '6px 12px', fontSize: 10, color: t.textMuted, textTransform: 'uppercase', letterSpacing: 0.5, background: t.bgTertiary, display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span>&#128274;</span> {tr('projects.section_enterprise')} <span style={{ fontWeight: 400, textTransform: 'none', fontSize: 9 }}>{tr('projects.section_enterprise_restricted')}</span>
                        </div>
                        {enterprise.map(p => projectRow(p, 0))}
                      </>
                    )}
                    {personal.length > 0 && (
                      <>
                        <div style={{ padding: '6px 12px', fontSize: 10, color: t.textMuted, textTransform: 'uppercase', letterSpacing: 0.5, background: t.bgTertiary }}>{tr('projects.section_personal')}</div>
                        {personal.map(p => projectRow(p, 0))}
                      </>
                    )}
                    {sharedWithMe.length > 0 && (
                      <>
                        <div style={{ padding: '6px 12px', fontSize: 10, color: t.textMuted, textTransform: 'uppercase', letterSpacing: 0.5, background: t.bgTertiary }}>{tr('share.section_shared')}</div>
                        {sharedWithMe.map(p => projectRow(p, 0))}
                      </>
                    )}
                  </>
                );
              }
              return filtered.map(p => projectRow(p, 0));
            })()}
          </div>
        </div>

        {/* Files panel */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
          {selectedProject ? (
            <>
              <div style={{ padding: '12px 16px 8px', borderBottom: `1px solid ${t.border}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <span style={{ color: t.text, fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {selectedProject.name}
                  {selectedProject.projectType === 'SYSTEM' && !isAdmin && <span style={{ color: t.textSecondary, fontSize: 11, marginLeft: 8 }}>{tr('projects.read_only')}</span>}
                  {selectedProject.projectType === 'SYSTEM' && isAdmin && <span style={{ color: t.textSecondary, fontSize: 11, marginLeft: 8 }}>{tr('projects.system_tag')}</span>}
                  {selectedProject.shareRole && (
                    <span style={{ color: t.info, fontSize: 11, marginLeft: 8 }}>
                      {selectedProject.shareRole === 'VIEWER'
                        ? tr('share.panel_viewer', { owner: selectedProject.sharedBy?.name || selectedProject.sharedBy?.email || '' })
                        : tr('share.panel_editor', { owner: selectedProject.sharedBy?.name || selectedProject.sharedBy?.email || '' })}
                    </span>
                  )}
                  {selectedProject.projectType === 'STARTUP' && (
                    <span style={{ color: t.warning, fontSize: 11, marginLeft: 8, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      &#128274; {tr('projects.enterprise_members_only')}
                    </span>
                  )}
                </span>
                </div>
                {(canShare(currentProject) || (currentProject?.payandaLinked && currentProject.payandaId)) && (
                  <div style={{ display: 'flex', gap: 6, marginLeft: 'auto' }}>
                    {canShare(currentProject) && (
                      <button
                        onClick={() => setShareTarget(currentProject)}
                        title={tr('share.button_share_title')}
                        style={{ background: t.btnBg, color: t.text, border: `1px solid ${t.btnBorder}`, borderRadius: 4, padding: '5px 12px', cursor: 'pointer', fontSize: 12 }}
                        onMouseEnter={(e) => { e.currentTarget.style.background = t.btnBgHover; }}
                        onMouseLeave={(e) => { e.currentTarget.style.background = t.btnBg; }}
                      >
                        {tr('share.button_share')}{(currentProject?.shareCount ?? 0) > 0 ? ` (${currentProject!.shareCount})` : ''}
                      </button>
                    )}
                    {currentProject?.payandaLinked && currentProject.payandaId && (
                      <a
                        href={plmProjectUrl(currentProject.payandaId)}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={tr('projects.open_in_plm_title')}
                        style={{ background: t.btnBg, color: t.text, border: `1px solid ${t.btnBorder}`, borderRadius: 4, padding: '5px 12px', fontSize: 12, textDecoration: 'none' }}
                      >
                        {tr('projects.open_in_plm')} &#8599;
                      </a>
                    )}
                  </div>
                )}
                {canWrite(selectedProject) && (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".sysml,.txt"
                      multiple
                      onChange={handleFileInput}
                      style={{ display: 'none' }}
                    />
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      style={{ background: t.btnBg, color: t.text, border: `1px solid ${t.btnBorder}`, borderRadius: 4, padding: '5px 12px', cursor: 'pointer', fontSize: 12 }}
                      onMouseEnter={(e) => { e.currentTarget.style.background = t.btnBgHover; }}
                      onMouseLeave={(e) => { e.currentTarget.style.background = t.btnBg; }}
                    >
                      {tr('projects.upload_button')}
                    </button>
                    <button onClick={createFile} style={{ background: t.accent, color: '#fff', border: 'none', borderRadius: 4, padding: '5px 12px', cursor: 'pointer', fontSize: 12 }}>
                      {tr('projects.new_file_button')}
                    </button>
                  </div>
                )}
              </div>
              <div
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={handleDrop}
                style={{
                  flex: 1, overflowY: 'auto', padding: 16,
                  display: 'flex', flexWrap: 'wrap', gap: 12, alignContent: 'flex-start',
                  border: dragOver ? `2px dashed ${t.info}` : '2px dashed transparent',
                  transition: 'border-color 0.15s',
                }}
              >
                {[...files].sort((a, b) => a.name.localeCompare(b.name)).map((file) => (
                  <div
                    key={file.id}
                    {...clickable(() => openFile(file))}
                    onContextMenu={(e) => onFileContextMenu(e, file)}
                    style={{
                      background: t.bgSecondary, border: `1px solid ${t.border}`, borderRadius: 6,
                      padding: '14px 18px', cursor: 'pointer', minWidth: 160,
                      transition: 'border-color 0.15s',
                      ...(mobile ? { width: '100%', display: 'grid', gridTemplateColumns: '1fr auto', alignItems: 'center', padding: '8px 4px 8px 14px' } : {}),
                    }}
                    onMouseEnter={(e) => { e.currentTarget.style.borderColor = t.info; loadEditor().catch(() => {}); }}
                    onMouseLeave={(e) => (e.currentTarget.style.borderColor = t.border)}
                  >
                    <div style={{ color: t.success, fontSize: 13, marginBottom: 4 }}>{file.name}</div>
                    <div style={{ color: t.textMuted, fontSize: 11 }}>{(file.size / 1024).toFixed(1)} KB</div>
                    {mobile && (
                      <MoreButton label={tr('projects.more_actions')} color={t.textSecondary} onOpen={(e) => onFileContextMenu(e, file)}
                        style={{ gridColumn: 2, gridRow: '1 / span 2' }} />
                    )}
                  </div>
                ))}
                {files.length === 0 && (
                  <div style={{ color: t.textMuted, fontSize: 13, textAlign: 'center', width: '100%', paddingTop: 40 }}>
                    {tr('projects.no_files')}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: t.textDim, fontSize: 14 }}>
              {tr('projects.select_prompt')}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
