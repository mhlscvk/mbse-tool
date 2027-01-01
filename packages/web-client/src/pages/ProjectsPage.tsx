import React, { useEffect, useState, useRef, useCallback } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../services/api-client.js';
import { noAnswerMessage, serverMessage, type ErrorBody } from '../utils/server-message.js';
import { useAuthStore } from '../store/auth.js';
import { useTheme } from '../store/theme.js';
import { useI18nStore } from '../store/i18n.js';
import { useIsMobile } from '../hooks/useIsMobile.js';
import { useLocalStorage } from '../hooks/useLocalStorage.js';
import { useRecentFiles } from '../hooks/useRecentFiles.js';
import { plain } from '../components/SearchList.js';
import Header from '../components/Layout/Header.js';
import NewProjectDialog from '../components/Projects/NewProjectDialog.js';
import ShareDialog from '../components/Projects/ShareDialog.js';
import { chooseDialog, confirmDialog, promptDialog } from '../components/ConfirmDialog.js';
import { plmProjectUrl } from '../config/payanda.js';
import { loadEditor, preloadEditorWhenIdle } from './lazy-pages.js';
import type { OpenedProject } from './NewPlanProjectPage.js';
import type { Project, SysMLFile, Startup, ProjectShareInvitation, ProjectShareAwaiting } from '@systemodel/shared-types';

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
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState('');
  const [closedSections, setClosedSections] = useLocalStorage<string[]>('systemodel:projects:closedSections', []);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [listFailed, setListFailed] = useState(false);
  const [notice, setNotice] = useState('');
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [shareTarget, setShareTarget] = useState<Project | null>(null);
  const [invitations, setInvitations] = useState<ProjectShareInvitation[]>([]);
  const [awaiting, setAwaiting] = useState<ProjectShareAwaiting[]>([]);
  const [userStartups, setUserStartups] = useState<Startup[]>([]);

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

  const showHome = () => {
    shownProject.current = null;
    setSelectedProject(null);
    setFiles([]);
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

  const createProject = async (name: string, startupId?: string) => {
    const project = await api.projects.create(name, undefined, undefined, startupId ? 'STARTUP' : 'USER', startupId);
    await refreshProjects();
    void selectProject(project);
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

  const projectItems = (project: Project): ContextMenuItem[] => {
    const download = { label: tr('projects.menu_download'), onClick: () => downloadProject(project) };
    const plm = project.payandaLinked && project.payandaId ? [{ label: tr('projects.menu_open_in_plm'), onClick: () => openInPlm(project) }] : [];
    if (project.isSystem && !isAdmin) return [download];
    // Shared with the user: project-level actions stay with the owner.
    if (project.shareRole) {
      return [download, ...plm, ...(project.shareId ? [{ label: tr('share.menu_leave'), onClick: () => { void leaveShare(project); }, danger: true }] : [])];
    }
    return [
      { label: tr('projects.menu_rename'), onClick: () => { void renameProject(project); } },
      ...(canShare(project) ? [{ label: tr('share.menu_share') + (project.shareCount ? ` (${project.shareCount})` : ''), onClick: () => setShareTarget(project) }] : []),
      ...(project.depth < 2 ? [{ label: tr('projects.menu_new_subproject'), onClick: () => { void createSubproject(project); } }] : []),
      ...plm,
      { label: tr(project.payandaLinked ? 'projects.menu_payanda_unlink' : 'projects.menu_payanda_link'), onClick: () => { void togglePayandaLink(project); } },
      download,
      { label: tr('projects.menu_delete'), onClick: () => { void deleteProject(project); }, danger: true },
    ];
  };

  const openMenu = (e: React.MouseEvent, items: ContextMenuItem[]) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ x: e.clientX, y: e.clientY, items });
  };
  const onProjectContextMenu = (e: React.MouseEvent, project: Project) => openMenu(e, projectItems(project));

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
      recent.refresh(selectedProject.id);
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
      recent.refresh(selectedProject.id);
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
      recent.refresh(selectedProject.id);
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

  /** At most one: shared with the user, then shared by them, then linked to Payanda. */
  const badge = (project: Project, depth: number) => {
    const [text, title] = project.shareRole && depth === 0
      ? [tr(project.shareRole === 'EDITOR' ? 'share.badge_editor' : 'share.badge_viewer'), tr('share.badge_shared_title', { owner: project.sharedBy?.name || project.sharedBy?.email || '', role: tr(project.shareRole === 'EDITOR' ? 'share.role_editor' : 'share.role_viewer') })]
      : !project.shareRole && project.shareCount ? [tr('share.badge_owner', { count: project.shareCount }), tr('share.badge_owner_title', { count: project.shareCount })]
        : project.payandaLinked ? ['Payanda', tr('projects.payanda_badge_title')] : [];
    return text && <span title={title} style={{ fontSize: 10, border: `1px solid ${t.border}`, color: t.textSecondary, borderRadius: 3, padding: '0 4px', flexShrink: 0 }}>{text}</span>;
  };

  // A function, not a component: a component made anew on every render would lose the keyboard focus.
  const projectRow = (project: Project, depth: number): React.ReactElement => {
    const children = (project.children ?? []).filter((c) => !found || found.has(c.id));
    const hasChildren = children.length > 0;
    const isCollapsed = !found && (collapsed[project.id] ?? false);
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
          {badge(project, depth)}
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
        {!isCollapsed && children.map((child) => projectRow(child, depth + 1))}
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
  // Searched: the projects with that name, what lies in them, and the projects they lie in
  const sought = plain(query.trim());
  const found = sought ? new Set<string>() : null;
  const seek = (nodes: Project[], inside: boolean): boolean => nodes.map((p) => {
    const hit = inside || plain(p.name).includes(sought);
    const below = seek(p.children ?? [], hit);
    if (hit || below) found!.add(p.id);
    return hit || below;
  }).includes(true);
  // The examples are there in both languages: only those in the user's are listed.
  const listed = projects.filter((p) => !(p.projectType === 'SYSTEM' && !p.parentId && p.name === (language === 'tr' ? 'Examples' : 'Örnekler')));
  if (found) seek(listed, false);
  const sections = ([
    ['personal', tr('projects.section_personal'), (p: Project) => p.projectType === 'USER' && !p.shareRole],
    ['shared', tr('share.section_shared'), (p: Project) => !!p.shareRole],
    ['enterprise', `${tr('projects.section_enterprise')} ${tr('projects.section_enterprise_restricted')}`, (p: Project) => p.projectType === 'STARTUP' && !p.shareRole],
    ['system', tr('projects.section_system'), (p: Project) => p.projectType === 'SYSTEM' && !p.shareRole],
  ] as const).map(([key, label, own]) => ({ key, label, list: listed.filter((p) => own(p) && (!found || found.has(p.id))) })).filter((x) => x.list.length > 0);

  const recent = useRecentFiles((id) => findProject(projects, id)?.name);

  const currentProject = selectedProject ? findProject(projects, selectedProject.id) ?? selectedProject : null;

  const button = (main = false): React.CSSProperties => ({
    background: main ? t.accent : t.btnBg, color: main ? '#fff' : t.text, border: `1px solid ${main ? t.accent : t.btnBorder}`,
    borderRadius: 4, padding: mobile ? '9px 12px' : '5px 12px', cursor: 'pointer', fontSize: 12, fontFamily: 'inherit', flexShrink: 0, whiteSpace: 'nowrap',
  });
  const tag: React.CSSProperties = { color: t.textSecondary, fontSize: 12, fontWeight: 400, marginLeft: 8 };
  const strip: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: mobile ? 'wrap' : 'nowrap', padding: '8px 16px', fontSize: 12, borderBottom: `1px solid ${t.border}` };
  /** One line: who, which project, and the answers. */
  const invitation = (key: string, text: string, name: string | null | undefined, email: string, project: string, role: string, answers: React.ReactNode) => {
    const line = tr(text, { who: name ? `${name} (${email})` : email, name: project, role: tr(role === 'EDITOR' ? 'share.role_editor' : 'share.role_viewer') });
    return (
      <div key={key} style={{ ...strip, background: t.accentBg, color: t.text }}>
        <span title={line} style={mobile ? { overflowWrap: 'anywhere' } : { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{line}</span>
        {answers}
      </div>
    );
  };

  // ─── Render ──────────────────────────────────────────────────────────────

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', background: t.bg }}>
      <Header project={currentProject ?? undefined} />
      {contextMenu && <ContextMenu menu={contextMenu} onClose={() => setContextMenu(null)} />}
      {shareTarget && (
        <ShareDialog project={shareTarget} onClose={() => setShareTarget(null)} onChanged={() => { refreshProjects(); refreshInvitations(); }} />
      )}
      {creating && <NewProjectDialog startups={userStartups} create={createProject} onClose={() => setCreating(false)} />}
      {notice && <div role="status" style={{ padding: '8px 16px', color: t.success, fontSize: 12, overflowWrap: 'anywhere', borderBottom: `1px solid ${t.border}` }}>{notice}</div>}
      {error && (
        <div role="alert" style={{ ...strip, color: t.error }}>
          <span style={{ overflowWrap: 'anywhere' }}>{error}</span>
          {listFailed && <button type="button" onClick={() => { setError(''); void refreshProjects(); }} style={button()}>{tr('project_address.retry')}</button>}
        </div>
      )}
      {invitations.map((inv) => invitation(inv.id, 'share.invitation_text', inv.invitedBy.name, inv.invitedBy.email, inv.projectName, inv.role, inv.status === 'AWAITING_OWNER' ? (
        <>
          <span style={{ color: t.info, flexShrink: 0 }}>{tr('share.waiting_for_owner')}</span>
          <button onClick={() => withdrawAcceptance(inv)} style={button()}>{tr('share.withdraw')}</button>
        </>
      ) : (
        <>
          <button onClick={() => acceptInvitation(inv)} style={button(true)}>{tr('share.accept')}</button>
          <button onClick={() => declineInvitation(inv)} style={button()}>{tr('share.decline')}</button>
        </>
      )))}
      {awaiting.map((a) => invitation(a.id, 'share.awaiting_text', a.userName, a.email, a.projectName, a.role, (
        <>
          <button onClick={() => confirmAwaiting(a)} style={button(true)}>{tr('share.confirm')}</button>
          <button onClick={() => rejectAwaiting(a)} style={button()}>{tr('share.reject')}</button>
        </>
      )))}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: mobile ? 'column' : 'row', overflow: mobile && !selectedProject ? 'auto' : 'hidden' }}>
        {/* Projects: beside the files; on phones instead of them, until a project is chosen */}
        {!(mobile && selectedProject) && (
        <div style={{ display: 'flex', flexDirection: 'column', ...(mobile ? { order: 2, flexShrink: 0 } : { width: 300, flexShrink: 0, borderRight: `1px solid ${t.border}` }) }}>
          <div style={{ display: 'flex', gap: 8, padding: '12px 12px 10px' }}>
            <input
              type="search" value={query} onChange={(e) => setQuery(e.target.value)}
              placeholder={tr('projects.search')} aria-label={tr('projects.search')}
              style={{ flex: 1, minWidth: 0, background: t.bgInput, border: `1px solid ${t.border}`, borderRadius: 4, padding: '6px 8px', color: t.text, fontSize: 12 }}
            />
            <button type="button" onClick={() => setCreating(true)} style={button(true)}>{tr('projects.new_project')}</button>
          </div>
          <div style={{ flex: 1, overflowY: mobile ? undefined : 'auto' }}>
            {!mobile && !found && recent.files.length > 0 && (
              <div {...clickable(showHome)} aria-current={!selectedProject} style={{ padding: '8px 14px', fontSize: 13, cursor: 'pointer', color: selectedProject ? t.textSecondary : t.text, background: selectedProject ? 'transparent' : t.bgSelected }}>{tr('projects.recent')}</div>
            )}
            {loading && <div style={{ padding: 16, color: t.textMuted, fontSize: 13 }}>{tr('projects.loading')}</div>}
            {found && sections.length === 0 && <div role="status" style={{ padding: 16, color: t.textMuted, fontSize: 13 }}>{tr('common.nothing_found')}</div>}
            {sections.map(({ key, label, list }) => {
              const open = !!found || !closedSections.includes(key);
              return (
                <section key={key} aria-label={label}>
                  <button
                    type="button" aria-expanded={open}
                    onClick={() => setClosedSections(open ? [...closedSections, key] : closedSections.filter((k) => k !== key))}
                    style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%', padding: mobile ? '12px' : '7px 12px', border: 'none', background: t.bgTertiary, color: t.textSecondary, fontSize: 12, fontFamily: 'inherit', textAlign: 'left', cursor: 'pointer' }}
                  ><span aria-hidden="true" style={{ fontSize: 9 }}>{open ? '\u25BC' : '\u25B6'}</span>{label}</button>
                  {open && list.map((p) => projectRow(p, 0))}
                </section>
              );
            })}
          </div>
        </div>
        )}

        {/* The files of a project, or the files opened last */}
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, ...(mobile && !selectedProject ? { flexShrink: 0 } : { flex: 1 }) }}>
          {selectedProject ? (
            <>
              <div style={{ padding: '10px 16px', borderBottom: `1px solid ${t.border}`, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {mobile && <button type="button" onClick={showHome} style={{ ...button(), background: 'none', border: 'none', color: t.info, paddingLeft: 0 }}>&#8249; {tr('nav.projects')}</button>}
                <span style={{ flex: 1, minWidth: mobile ? 70 : 120, color: t.text, fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {currentProject!.name}
                  {selectedProject.projectType === 'SYSTEM' && <span style={tag}>{tr(isAdmin ? 'projects.system_tag' : 'projects.read_only')}</span>}
                  {selectedProject.shareRole && <span style={tag}>{tr(selectedProject.shareRole === 'VIEWER' ? 'share.panel_viewer' : 'share.panel_editor', { owner: selectedProject.sharedBy?.name || selectedProject.sharedBy?.email || '' })}</span>}
                  {selectedProject.projectType === 'STARTUP' && <span style={tag}>{tr('projects.enterprise_members_only')}</span>}
                </span>
                {canWrite(selectedProject) && (
                  <>
                    <input ref={fileInputRef} type="file" accept=".sysml,.txt" multiple onChange={handleFileInput} style={{ display: 'none' }} />
                    <button type="button" onClick={createFile} style={button(true)}>{tr('projects.new_file_button')}</button>
                  </>
                )}
                <button
                  type="button" aria-haspopup="menu" aria-expanded={!!contextMenu} style={button()}
                  onClick={(e) => {
                    const box = e.currentTarget.getBoundingClientRect();
                    setContextMenu({ x: Math.max(8, box.right - 220), y: box.bottom + 4, items: [
                      ...(canWrite(selectedProject) ? [{ label: tr('projects.upload_button'), onClick: () => fileInputRef.current?.click() }] : []),
                      ...projectItems(currentProject!),
                    ] });
                  }}
                >{tr('projects.more')} <span aria-hidden="true" style={{ fontSize: 9 }}>&#9660;</span></button>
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
            recent.files.length > 0 ? (
              <section aria-label={tr('projects.recent')} style={{ padding: mobile ? '12px 12px 4px' : 24 }}>
                <h2 style={{ margin: '0 0 12px', color: t.text, fontSize: 15, fontWeight: 600 }}>{tr('projects.recent')}</h2>
                <div style={{ display: 'flex', flexDirection: mobile ? 'column' : 'row', flexWrap: 'wrap', gap: mobile ? 8 : 12 }}>
                  {recent.files.map((f) => (
                    <Link
                      key={f.fileId} to={`/projects/${f.projectId}/files/${f.fileId}`}
                      onMouseEnter={() => { loadEditor().catch(() => {}); }}
                      style={{ padding: '12px 16px', minWidth: 200, background: t.bgSecondary, border: `1px solid ${t.border}`, borderRadius: 6, textDecoration: 'none' }}
                    >
                      <span style={{ display: 'block', color: t.text, fontSize: 14, overflowWrap: 'anywhere' }}>{f.fileName}</span>
                      <span style={{ display: 'block', color: t.textSecondary, fontSize: 12, marginTop: 2 }}>{f.projectName}</span>
                    </Link>
                  ))}
                </div>
              </section>
            ) : !mobile && !loading && !recent.loading && (
              <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: t.textSecondary, fontSize: 14 }}>{tr('projects.select_prompt')}</div>
            )
          )}
        </div>
      </div>
    </div>
  );
}
