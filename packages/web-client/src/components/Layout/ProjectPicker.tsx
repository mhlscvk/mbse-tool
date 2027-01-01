import React, { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { Project } from '@systemodel/shared-types';
import { api } from '../../services/api-client.js';
import { useTheme } from '../../store/theme.js';
import SearchList, { type SearchOption } from '../SearchList.js';

const ALL = 'all';

const flat = (projects: Project[], depth = 0): SearchOption[] =>
  projects.flatMap((p) => [{ id: p.id, name: p.name, depth }, ...flat(p.children ?? [], depth + 1)]);

/** Where the user is: the open project's name. Opens the list of projects, which is asked for only then. */
export default function ProjectPicker({ id, name, beforeLeave, style }: {
  id?: string; name?: string; style?: React.CSSProperties;
  /** Asked before another project is opened; false: stay. */
  beforeLeave?: () => Promise<boolean>;
}) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [projects, setProjects] = useState<SearchOption[] | null>(null);
  const [error, setError] = useState('');

  const load = () => {
    setError('');
    api.projects.list().then((list) => setProjects(flat(list)))
      .catch((e) => { setProjects(null); setError(e instanceof Error ? e.message : tr('projects.err_load_projects')); });
  };
  const choose = async (chosen: string) => {
    if (beforeLeave && !(await beforeLeave())) return;
    navigate('/projects', chosen === ALL ? undefined : { state: { openProject: chosen } });
  };

  const all = pathname === '/projects' ? [] : [{ id: ALL, name: tr('nav.all_projects') }];
  return (
    <SearchList
      label={tr('nav.choose_project')} value={id} error={error} onOpen={load} onChoose={choose}
      options={projects && [...all, ...projects]}
      buttonStyle={{ background: 'transparent', border: 'none', borderRadius: 4, color: t.text, fontSize: 14, padding: '6px 4px', ...style }}
    >{name || tr('nav.projects')}</SearchList>
  );
}
